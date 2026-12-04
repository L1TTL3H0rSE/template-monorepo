package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"runtime"
	"time"

	_ "modernc.org/sqlite"
)

//go:embed migrations/*.sql
var migrations embed.FS

var errConflict = errors.New("ключ отправки уже относится к другим данным")

type store struct {
	db          *sql.DB
	attachments string
}

func openStore(ctx context.Context, dataDir string) (*store, error) {
	attachments := filepath.Join(dataDir, "attachments")
	if err := os.MkdirAll(attachments, 0o700); err != nil {
		return nil, err
	}
	db, err := sql.Open("sqlite", filepath.Join(dataDir, "feedback.sqlite")+"?_pragma=foreign_keys(1)&_pragma=busy_timeout(5000)")
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	if err := migrate(ctx, db); err != nil {
		return nil, errors.Join(err, db.Close())
	}
	return &store{db: db, attachments: attachments}, nil
}

func migrate(ctx context.Context, db *sql.DB) error {
	files, err := migrations.ReadDir("migrations")
	if err != nil {
		return err
	}
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer rollback(tx)
	if _, err := tx.ExecContext(ctx, "CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY) STRICT"); err != nil {
		return err
	}
	for _, file := range files {
		var applied int
		if err := tx.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM migrations WHERE name = ?)", file.Name()).Scan(&applied); err != nil {
			return err
		}
		if applied != 0 {
			continue
		}
		script, err := migrations.ReadFile("migrations/" + file.Name())
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, string(script)); err != nil {
			return fmt.Errorf("%s: %w", file.Name(), err)
		}
		if _, err := tx.ExecContext(ctx, "INSERT INTO migrations(name) VALUES (?)", file.Name()); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (s *store) submit(ctx context.Context, threadID, key string, input submission, png []byte) (json.RawMessage, error) {
	payload, err := json.Marshal(input)
	if err != nil {
		return nil, err
	}
	digest := sha256.Sum256(append(payload, png...))
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer rollback(tx)

	scope := threadID
	if scope == "" {
		scope = "new-thread"
	}

	var previousDigest []byte
	var response string
	err = tx.QueryRowContext(ctx, "SELECT digest, response FROM requests WHERE scope = ? AND key = ?", scope, key).Scan(&previousDigest, &response)
	if err == nil {
		if !bytes.Equal(previousDigest, digest[:]) {
			return nil, errConflict
		}
		return json.RawMessage(response), nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return nil, err
	}

	createdAt := time.Now().UTC().Format("2006-01-02T15:04:05.000000000Z")
	if input.Context != nil {
		threadID = rand.Text()
		data, err := json.Marshal(input.Context)
		if err != nil {
			return nil, err
		}
		if _, err := tx.ExecContext(ctx, "INSERT INTO threads(id, status, context, created_at) VALUES (?, 'open', ?, ?)", threadID, string(data), createdAt); err != nil {
			return nil, err
		}
	} else {
		var exists int
		if err := tx.QueryRowContext(ctx, "SELECT 1 FROM threads WHERE id = ?", threadID).Scan(&exists); err != nil {
			return nil, err
		}
	}

	comment := Comment{ID: rand.Text(), Author: input.Author, Text: input.Text, CreatedAt: createdAt}
	if len(png) > 0 {
		comment.AttachmentID = rand.Text()
	}
	if _, err := tx.ExecContext(ctx, "INSERT INTO comments(id, thread_id, author, body, attachment_id, created_at) VALUES (?, ?, ?, ?, NULLIF(?, ''), ?)",
		comment.ID, threadID, comment.Author, comment.Text, comment.AttachmentID, comment.CreatedAt); err != nil {
		return nil, err
	}
	var result any = comment
	if input.Context != nil {
		result = Thread{ID: threadID, Status: "open", Context: *input.Context, CreatedAt: createdAt, Comments: []Comment{comment}}
	}
	body, err := json.Marshal(result)
	if err != nil {
		return nil, err
	}
	if _, err := tx.ExecContext(ctx, "INSERT INTO requests(scope, key, digest, comment_id, response) VALUES (?, ?, ?, ?, ?)",
		scope, key, digest[:], comment.ID, string(body)); err != nil {
		return nil, err
	}
	if comment.AttachmentID != "" {
		if err := s.writeAttachment(comment.AttachmentID, png); err != nil {
			return nil, err
		}
	}
	if err := tx.Commit(); err != nil {
		// Не удаляем PNG при неопределённом исходе commit: его может видеть клиент.
		return nil, err
	}
	return body, nil
}

func (s *store) writeAttachment(id string, png []byte) error {
	file, err := os.CreateTemp(s.attachments, ".upload-")
	if err != nil {
		return err
	}
	defer func() {
		_ = file.Close()
		if err := os.Remove(file.Name()); err != nil && !errors.Is(err, os.ErrNotExist) {
			slog.Warn("не удалось удалить временный PNG", "error", err)
		}
	}()
	if _, err := file.Write(png); err != nil {
		return err
	}
	if err := file.Sync(); err != nil {
		return err
	}
	if err := file.Close(); err != nil {
		return err
	}
	if err := os.Rename(file.Name(), filepath.Join(s.attachments, id+".png")); err != nil {
		return err
	}
	if runtime.GOOS != "windows" {
		dir, err := os.Open(s.attachments)
		if err != nil {
			return err
		}
		defer func() { _ = dir.Close() }()
		return dir.Sync()
	}
	return nil
}

const threadRows = `SELECT t.id, t.status, t.context, t.created_at, c.id, c.author, c.body, c.created_at, COALESCE(c.attachment_id, '')
	FROM threads t JOIN comments c ON c.thread_id = t.id
	WHERE `

func readThreads(ctx context.Context, db interface {
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
}, filter string, args ...any) ([]Thread, error) {
	rows, err := db.QueryContext(ctx, threadRows+filter+" ORDER BY t.created_at DESC, t.id, c.created_at, c.id", args...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	threads := []Thread{}
	for rows.Next() {
		var thread Thread
		var comment Comment
		var contextJSON string
		if err := rows.Scan(&thread.ID, &thread.Status, &contextJSON, &thread.CreatedAt,
			&comment.ID, &comment.Author, &comment.Text, &comment.CreatedAt, &comment.AttachmentID); err != nil {
			return nil, err
		}
		if len(threads) == 0 || threads[len(threads)-1].ID != thread.ID {
			if err := json.Unmarshal([]byte(contextJSON), &thread.Context); err != nil {
				return nil, err
			}
			threads = append(threads, thread)
		}
		current := &threads[len(threads)-1]
		current.Comments = append(current.Comments, comment)
	}
	return threads, rows.Err()
}

func (s *store) changeStatus(ctx context.Context, id, status string) (Thread, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Thread{}, err
	}
	defer rollback(tx)
	if _, err := tx.ExecContext(ctx, "UPDATE threads SET status = ? WHERE id = ?", status, id); err != nil {
		return Thread{}, err
	}
	threads, err := readThreads(ctx, tx, "t.id = ?", id)
	if err != nil {
		return Thread{}, err
	}
	if len(threads) == 0 {
		return Thread{}, sql.ErrNoRows
	}
	return threads[0], tx.Commit()
}

func rollback(tx *sql.Tx) {
	if err := tx.Rollback(); err != nil && !errors.Is(err, sql.ErrTxDone) {
		slog.Warn("не удалось откатить транзакцию", "error", err)
	}
}
