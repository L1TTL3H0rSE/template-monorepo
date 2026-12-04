package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"syscall"
	"time"
)

func main() {
	if err := run(); err != nil {
		slog.Error("сервис комментариев остановлен", "error", err)
		os.Exit(1)
	}
}

func run() error {
	token := os.Getenv("DESIGN_FEEDBACK_TOKEN")
	if len(token) < 32 {
		return errors.New("DESIGN_FEEDBACK_TOKEN должен содержать не менее 32 байт")
	}
	origin := os.Getenv("DESIGN_FEEDBACK_ORIGIN")
	parsed, err := url.Parse(origin)
	if err != nil || parsed.Host == "" || (parsed.Scheme != "https" && parsed.Scheme != "http") || parsed.User != nil || origin != parsed.Scheme+"://"+parsed.Host {
		return errors.New("укажите публичный origin в DESIGN_FEEDBACK_ORIGIN без завершающего слэша")
	}
	dataDir := os.Getenv("DESIGN_FEEDBACK_DATA_DIR")
	if dataDir == "" {
		return errors.New("укажите постоянный каталог DESIGN_FEEDBACK_DATA_DIR")
	}
	addr := os.Getenv("DESIGN_FEEDBACK_ADDR")
	if addr == "" {
		addr = "127.0.0.1:8787"
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	store, err := openStore(ctx, dataDir)
	if err != nil {
		return fmt.Errorf("открытие хранилища: %w", err)
	}
	defer func() {
		if err := store.db.Close(); err != nil {
			slog.Warn("не удалось закрыть SQLite", "error", err)
		}
	}()

	server := http.Server{
		Addr:              addr,
		Handler:           newHandler(store, token, origin),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       30 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       time.Minute,
		MaxHeaderBytes:    16 << 10,
	}
	result := make(chan error, 1)
	go func() { result <- server.ListenAndServe() }()
	slog.Info("сервис комментариев запущен", "addr", addr)
	select {
	case err := <-result:
		if !errors.Is(err, http.ErrServerClosed) {
			return err
		}
		return nil
	case <-ctx.Done():
		shutdown, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		return server.Shutdown(shutdown)
	}
}
