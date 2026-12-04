package main

import (
	"bytes"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"image/png"
	"io"
	"log/slog"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const (
	apiPrefix   = "/design-feedback/v1"
	maxPayload  = 32 << 10
	maxPNG      = 5 << 20
	maxRequest  = maxPayload + maxPNG + 16<<10
	tokenHeader = "X-Design-Feedback-Token"
)

type api struct {
	store *store
}

func newHandler(store *store, token, origin string) http.Handler {
	a := api{store}
	pinnedToken := sha256.Sum256([]byte(token))
	mux := http.NewServeMux()
	mux.HandleFunc("GET "+apiPrefix+"/threads", a.listThreads)
	mux.HandleFunc("GET "+apiPrefix+"/threads/{id}", a.getThread)
	mux.HandleFunc("POST "+apiPrefix+"/threads", a.submit)
	mux.HandleFunc("POST "+apiPrefix+"/threads/{id}/comments", a.submit)
	mux.HandleFunc("PATCH "+apiPrefix+"/threads/{id}", a.patch)
	mux.HandleFunc("GET "+apiPrefix+"/attachments/{id}", a.attachment)

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "private, no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		provided := sha256.Sum256([]byte(r.Header.Get(tokenHeader)))
		if subtle.ConstantTimeCompare(provided[:], pinnedToken[:]) != 1 {
			writeError(w, http.StatusUnauthorized, "нужен доступ к каталогу")
			return
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			requestOrigin := r.Header.Get("Origin")
			site := r.Header.Get("Sec-Fetch-Site")
			if requestOrigin != origin || site == "cross-site" || site == "same-site" {
				writeError(w, http.StatusForbidden, "запрос с другого сайта")
				return
			}
		}
		mux.ServeHTTP(w, r)
	})
}

func (a api) listThreads(w http.ResponseWriter, r *http.Request) {
	query := r.URL.Query()
	revision := query.Get("revision")
	if revision == "" {
		writeError(w, http.StatusBadRequest, "укажите revision")
		return
	}
	filter := "t.revision = ?"
	args := []any{revision}
	if frame := query.Get("frame"); frame != "" {
		filter += ` AND ((t.frame = ? AND
			(COALESCE(json_extract(t.context, '$.mode'), '') <> 'product' OR
			COALESCE(json_extract(t.context, '$.screen'), '') = '')`
		args = append(args, frame)
		if state := query.Get("state"); state != "" {
			filter += " AND t.state = ?"
			args = append(args, state)
		}
		filter += `) OR (json_extract(t.context, '$.mode') = 'product' AND
			json_extract(t.context, '$.screen') = ?))`
		args = append(args, frame)
	} else if state := query.Get("state"); state != "" {
		filter += " AND t.state = ?"
		args = append(args, state)
	}
	threads, err := readThreads(r.Context(), a.store.db, filter, args...)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, threads)
}

func (a api) getThread(w http.ResponseWriter, r *http.Request) {
	threads, err := readThreads(r.Context(), a.store.db, "t.id = ?", r.PathValue("id"))
	if err != nil {
		writeStoreError(w, err)
		return
	}
	if len(threads) == 0 {
		writeStoreError(w, sql.ErrNoRows)
		return
	}
	writeJSON(w, http.StatusOK, threads[0])
}

func (a api) submit(w http.ResponseWriter, r *http.Request) {
	key := r.Header.Get("Idempotency-Key")
	if key == "" || len(key) > 160 || strings.ContainsAny(key, " \t,") {
		writeError(w, http.StatusBadRequest, "укажите Idempotency-Key")
		return
	}
	var input submission
	r.Body = http.MaxBytesReader(w, r.Body, maxRequest)
	image, err := readSubmission(r, &input)
	if err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			writeError(w, http.StatusRequestEntityTooLarge, "запрос превышает лимит")
			return
		}
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	threadID := r.PathValue("id")
	if err := input.validate(threadID == ""); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	response, err := a.store.submit(r.Context(), threadID, key, input, image)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, response)
}

func readSubmission(r *http.Request, input *submission) ([]byte, error) {
	contentType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil {
		return nil, errors.New("укажите Content-Type")
	}
	if contentType == "application/json" {
		return nil, decodeJSON(r.Body, input)
	}
	if contentType != "multipart/form-data" {
		return nil, errors.New("допустимы application/json и multipart/form-data")
	}
	parts, err := r.MultipartReader()
	if err != nil {
		return nil, errors.New("некорректная multipart-форма")
	}
	var payload, image []byte
	for {
		part, err := parts.NextPart()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return nil, fmt.Errorf("некорректная multipart-форма: %w", err)
		}
		switch part.FormName() {
		case "payload":
			if payload != nil {
				return nil, errors.New("поле payload указано дважды")
			}
			payload, err = readLimited(part, maxPayload)
		case "screenshot":
			if image != nil {
				return nil, errors.New("поле screenshot указано дважды")
			}
			if part.Header.Get("Content-Type") != "image/png" {
				return nil, errors.New("снимок должен быть в формате PNG")
			}
			image, err = readLimited(part, maxPNG)
		default:
			return nil, errors.New("неизвестное поле multipart-формы")
		}
		if err != nil {
			return nil, err
		}
	}
	if err := decodeJSON(bytes.NewReader(payload), input); err != nil {
		return nil, err
	}
	if image != nil {
		config, err := png.DecodeConfig(bytes.NewReader(image))
		if err != nil || config.Width > 4096 || config.Height > 4096 || config.Width*config.Height > 8_000_000 {
			return nil, errors.New("PNG повреждён или слишком велик")
		}
		decoded, err := png.Decode(bytes.NewReader(image))
		if err != nil {
			return nil, errors.New("PNG повреждён")
		}
		// В файл попадают пиксели, без вложенных метаданных исходного PNG.
		var sanitized bytes.Buffer
		if err := png.Encode(&sanitized, decoded); err != nil {
			return nil, errors.New("не удалось обработать PNG")
		}
		if sanitized.Len() > maxPNG {
			return nil, &http.MaxBytesError{Limit: maxPNG}
		}
		image = sanitized.Bytes()
	}
	return image, nil
}

func (a api) patch(w http.ResponseWriter, r *http.Request) {
	var input struct {
		Status string `json:"status"`
	}
	if err := decodeJSON(r.Body, &input); err != nil {
		writeError(w, http.StatusBadRequest, "некорректный JSON")
		return
	}
	switch input.Status {
	case "open", "in-progress", "resolved":
	default:
		writeError(w, http.StatusBadRequest, "неизвестный статус")
		return
	}
	thread, err := a.store.changeStatus(r.Context(), r.PathValue("id"), input.Status)
	if err != nil {
		writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, thread)
}

func (a api) attachment(w http.ResponseWriter, r *http.Request) {
	var id string
	if err := a.store.db.QueryRowContext(r.Context(), "SELECT attachment_id FROM comments WHERE attachment_id = ?", r.PathValue("id")).Scan(&id); err != nil {
		writeStoreError(w, err)
		return
	}
	file, err := os.Open(filepath.Join(a.store.attachments, id+".png"))
	if err != nil {
		writeStoreError(w, err)
		return
	}
	defer func() { _ = file.Close() }()
	w.Header().Set("Content-Type", "image/png")
	w.Header().Set("Content-Security-Policy", "default-src 'none'; sandbox")
	http.ServeContent(w, r, id+".png", time.Time{}, file)
}

func readLimited(reader io.Reader, limit int64) ([]byte, error) {
	data, err := io.ReadAll(io.LimitReader(reader, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(data)) > limit {
		return nil, &http.MaxBytesError{Limit: limit}
	}
	return data, nil
}

func decodeJSON(reader io.Reader, dst any) error {
	data, err := readLimited(reader, maxPayload)
	if err != nil {
		return err
	}
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(dst); err != nil {
		return errors.New("некорректный JSON")
	}
	if err := decoder.Decode(new(any)); !errors.Is(err, io.EOF) {
		return errors.New("ожидался один JSON-объект")
	}
	return nil
}

func writeStoreError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, sql.ErrNoRows):
		writeError(w, http.StatusNotFound, "запись не найдена")
	case errors.Is(err, errConflict):
		writeError(w, http.StatusConflict, err.Error())
	default:
		slog.Error("ошибка хранилища комментариев", "error", err)
		writeError(w, http.StatusInternalServerError, "хранилище недоступно")
	}
}

func writeError(w http.ResponseWriter, status int, message string) {
	writeJSON(w, status, struct {
		Error string `json:"error"`
	}{message})
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(value); err != nil {
		slog.Warn("не удалось отправить ответ", "error", err)
	}
}
