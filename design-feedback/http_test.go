package main

import (
	"bytes"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/textproto"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

const (
	testToken   = "server-only-test-token-that-is-at-least-32-bytes"
	testOrigin  = "https://design.example"
	threadInput = `{"author":"Reviewer","text":"Сломался диалог","context":{"url":"https://demo.example/characters","appBuildId":"product-build","screen":"characters","state":"invalid","viewport":{"width":390,"height":844},"element":"save","point":{"x":0.5,"y":0.25},"showcaseRevision":"rev-a","frame":"screens/characters","fixture":"name-taken","side":"vue","mode":"compare"}}`
)

func testStore(t *testing.T, dir string) *store {
	t.Helper()
	store, err := openStore(t.Context(), dir)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = store.db.Close() })
	return store
}

func request(t *testing.T, handler http.Handler, method, path, body, contentType, key, token, origin string, expected int) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(method, apiPrefix+path, strings.NewReader(body))
	req.Header.Set("Content-Type", contentType)
	req.Header.Set("Idempotency-Key", key)
	req.Header.Set(tokenHeader, token)
	req.Header.Set("Origin", origin)
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, req)
	if response.Code != expected {
		t.Errorf("%s %s: %d вместо %d, %s", method, path, response.Code, expected, response.Body)
	}
	return response
}

func form(t *testing.T, message string, attachment []byte) (string, string) {
	t.Helper()
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	if err := writer.WriteField("payload", message); err != nil {
		t.Fatal(err)
	}
	part, err := writer.CreatePart(textproto.MIMEHeader{
		"Content-Disposition": {`form-data; name="screenshot"; filename="../../escape.png"`},
		"Content-Type":        {"image/png"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := part.Write(attachment); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	return body.String(), writer.FormDataContentType()
}

func testPNG(t *testing.T) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 1, 1))
	img.Set(0, 0, color.RGBA{R: 255, A: 255})
	var out bytes.Buffer
	if err := png.Encode(&out, img); err != nil {
		t.Fatal(err)
	}
	return out.Bytes()
}

func TestProtectsAllRoutes(t *testing.T) {
	handler := newHandler(nil, testToken, testOrigin)
	for _, route := range [][2]string{
		{"GET", "/threads?revision=rev-a"},
		{"GET", "/threads/id"},
		{"GET", "/attachments/id"},
		{"HEAD", "/attachments/id"},
		{"POST", "/threads"},
		{"POST", "/threads/id/comments"},
		{"PATCH", "/threads/id"},
	} {
		response := request(t, handler, route[0], route[1], "", "", "", "browser-forged", "", http.StatusUnauthorized)
		if got := response.Header().Get("Cache-Control"); got != "private, no-store" {
			t.Errorf("Cache-Control: %q", got)
		}
	}
	request(t, handler, "POST", "/threads", threadInput, "application/json", "csrf", testToken, "https://foreign.example", http.StatusForbidden)
	req := httptest.NewRequest("PATCH", apiPrefix+"/threads/id", nil)
	req.Header.Set(tokenHeader, testToken)
	req.Header.Set("Sec-Fetch-Site", "cross-site")
	out := httptest.NewRecorder()
	handler.ServeHTTP(out, req)
	if out.Code != http.StatusForbidden {
		t.Fatalf("cross-site request got %d", out.Code)
	}
}

func TestScreenFilterIncludesLegacyProductThread(t *testing.T) {
	handler := newHandler(testStore(t, t.TempDir()), testToken, testOrigin)
	body := strings.NewReplacer(
		`"frame":"screens/characters"`, `"frame":"components/button/primary"`,
		`"screen":"characters"`, `"screen":"screens/characters/list"`,
		`"mode":"compare"`, `"mode":"product"`,
	).Replace(threadInput)
	request(t, handler, "POST", "/threads", body, "application/json", "product", testToken, testOrigin, http.StatusCreated)
	result := request(t, handler, "GET", "/threads?revision=rev-a&frame=screens/characters/list&state=list", "", "", "", testToken, "", http.StatusOK)
	var threads []Thread
	if err := json.Unmarshal(result.Body.Bytes(), &threads); err != nil || len(threads) != 1 {
		t.Fatalf("ожидали один продуктовый тред: %s (%v)", result.Body, err)
	}
	result = request(t, handler, "GET", "/threads?revision=rev-a&frame=components/button/primary&state=invalid", "", "", "", testToken, "", http.StatusOK)
	if strings.TrimSpace(result.Body.String()) != "[]" {
		t.Fatalf("продуктовый тред попал в фрейм компонента: %s", result.Body)
	}
}

func TestThreadPersistedAcrossRestartAndBackup(t *testing.T) {
	dir := t.TempDir()
	data := testStore(t, dir)
	handler := newHandler(data, testToken, testOrigin)
	attachment := testPNG(t)
	body, contentType := form(t, threadInput, attachment)
	responses := make([]string, 4)
	var wait sync.WaitGroup
	for i := range responses {
		wait.Go(func() {
			result := request(t, handler, "POST", "/threads", body, contentType, "thread-key", testToken, testOrigin, http.StatusCreated)
			responses[i] = result.Body.String()
		})
	}
	wait.Wait()
	for _, response := range responses[1:] {
		if response != responses[0] {
			t.Fatalf("повторная отправка вернула другой тред: %s", response)
		}
	}
	var thread Thread
	if err := json.Unmarshal([]byte(responses[0]), &thread); err != nil || len(thread.Comments) != 1 || thread.Status != "open" {
		t.Fatalf("неверный тред: %+v, %v", thread, err)
	}
	attachmentID := thread.Comments[0].AttachmentID
	if attachmentID == "" {
		t.Fatal("у комментария нет вложения")
	}
	imagePath := "/attachments/" + attachmentID
	threadPath := "/threads/" + thread.ID
	commentBody := `{"author":"Автор","text":"Исправлено"}`
	request(t, handler, "POST", "/threads", threadInput, "application/json", "thread-key", testToken, testOrigin, http.StatusConflict)
	result := request(t, handler, "POST", threadPath+"/comments", commentBody, "application/json", "reply", testToken, testOrigin, http.StatusCreated)
	repeat := request(t, handler, "POST", threadPath+"/comments", commentBody, "application/json", "reply", testToken, testOrigin, http.StatusCreated)
	if result.Body.String() != repeat.Body.String() {
		t.Fatal("повтор комментария создал новую запись")
	}
	request(t, handler, "PATCH", threadPath, `{"status":"in-progress"}`, "application/json", "", testToken, testOrigin, http.StatusOK)
	request(t, handler, "PATCH", threadPath, `{"status":"closed"}`, "application/json", "", testToken, testOrigin, http.StatusBadRequest)
	if err := data.db.Close(); err != nil {
		t.Fatal(err)
	}
	restarted := testStore(t, dir)
	handler = newHandler(restarted, testToken, testOrigin)
	result = request(t, handler, "POST", "/threads", body, contentType, "thread-key", testToken, testOrigin, http.StatusCreated)
	if result.Body.String() != responses[0] {
		t.Fatal("потерян ключ исходной отправки")
	}
	if err := restarted.db.Close(); err != nil {
		t.Fatal(err)
	}
	backupDir := filepath.Join(t.TempDir(), "backup")
	if err := os.CopyFS(backupDir, os.DirFS(dir)); err != nil {
		t.Fatal(err)
	}
	handler = newHandler(testStore(t, backupDir), testToken, testOrigin)
	result = request(t, handler, "GET", "/threads?revision=rev-a&frame=screens%2Fcharacters&state=invalid", "", "", "", testToken, "", http.StatusOK)
	var all []Thread
	if err := json.Unmarshal(result.Body.Bytes(), &all); err != nil || len(all) != 1 || len(all[0].Comments) != 2 || all[0].Status != "in-progress" || all[0].Context.Viewport.Width != 390 {
		t.Fatalf("неверный список после восстановления: %s, %v", result.Body, err)
	}
	result = request(t, handler, "GET", "/threads?revision=rev-b", "", "", "", testToken, "", http.StatusOK)
	if strings.TrimSpace(result.Body.String()) != "[]" {
		t.Fatal("список содержит данные другой ревизии")
	}
	request(t, handler, "GET", threadPath, "", "", "", testToken, "", http.StatusOK)
	result = request(t, handler, "GET", imagePath, "", "", "", testToken, "", http.StatusOK)
	decoded, err := png.Decode(result.Body)
	if err != nil || color.RGBAModel.Convert(decoded.At(0, 0)) != (color.RGBA{R: 255, A: 255}) || result.Header().Get("Content-Type") != "image/png" {
		t.Fatalf("неверное вложение после восстановления: %v", err)
	}
	request(t, handler, "GET", imagePath, "", "", "", "", "", http.StatusUnauthorized)
}

func TestAttachmentFailureLeavesNoThreadAndAllowsRetry(t *testing.T) {
	data := testStore(t, t.TempDir())
	handler := newHandler(data, testToken, testOrigin)
	invalid, contentType := form(t, threadInput, []byte("не PNG"))
	request(t, handler, "POST", "/threads", invalid, contentType, "upload", testToken, testOrigin, http.StatusBadRequest)
	overLimit, contentType := form(t, threadInput, bytes.Repeat([]byte{1}, maxPNG+1))
	request(t, handler, "POST", "/threads", overLimit, contentType, "upload", testToken, testOrigin, http.StatusRequestEntityTooLarge)
	if err := os.Remove(data.attachments); err != nil {
		t.Fatal(err)
	}
	body, contentType := form(t, threadInput, testPNG(t))
	request(t, handler, "POST", "/threads", body, contentType, "upload", testToken, testOrigin, http.StatusInternalServerError)
	result := request(t, handler, "GET", "/threads?revision=rev-a", "", "", "", testToken, "", http.StatusOK)
	if strings.TrimSpace(result.Body.String()) != "[]" {
		t.Fatal("неотправленный снимок остался в треде")
	}
	request(t, handler, "POST", "/threads", threadInput, "application/json", "upload", testToken, testOrigin, http.StatusCreated)
}
