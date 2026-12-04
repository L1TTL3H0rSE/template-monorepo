package main

import (
	"errors"
	"net/url"
	"strings"
)

type Viewport struct {
	Width  int `json:"width"`
	Height int `json:"height"`
}

type Point struct {
	X float64 `json:"x"`
	Y float64 `json:"y"`
}

type DefectContext struct {
	URL              string   `json:"url,omitempty"`
	AppBuildID       string   `json:"appBuildId,omitempty"`
	Screen           string   `json:"screen,omitempty"`
	State            string   `json:"state,omitempty"`
	Viewport         Viewport `json:"viewport"`
	Element          string   `json:"element,omitempty"`
	Selector         string   `json:"selector,omitempty"`
	Point            *Point   `json:"point,omitempty"`
	Scroll           *Point   `json:"scroll,omitempty"`
	ShowcaseRevision string   `json:"showcaseRevision"`
	Frame            string   `json:"frame"`
	Fixture          string   `json:"fixture,omitempty"`
	Side             string   `json:"side"`
	Mode             string   `json:"mode,omitempty"`
}

type submission struct {
	Author  string         `json:"author"`
	Text    string         `json:"text"`
	Context *DefectContext `json:"context,omitempty"`
}

func (s *submission) validate(createsThread bool) error {
	s.Author = strings.TrimSpace(s.Author)
	s.Text = strings.TrimSpace(s.Text)
	if s.Author == "" || len(s.Author) > 160 || s.Text == "" || len(s.Text) > 12_000 {
		return errors.New("укажите автора до 160 байт и текст до 12000 байт")
	}
	if createsThread != (s.Context != nil) {
		return errors.New("контекст требуется при создании треда")
	}
	if s.Context == nil {
		return nil
	}
	c := s.Context
	if c.ShowcaseRevision == "" || c.Frame == "" || (c.Side != "html" && c.Side != "vue") {
		return errors.New("укажите ревизию, фрейм и сторону html или vue")
	}
	if c.Viewport.Width <= 0 || c.Viewport.Width > 32768 || c.Viewport.Height <= 0 || c.Viewport.Height > 32768 {
		return errors.New("размер viewport должен быть от 1 до 32768")
	}
	if c.URL != "" {
		parsed, err := url.Parse(c.URL)
		if err != nil || parsed.Host == "" || parsed.User != nil || (parsed.Scheme != "https" && parsed.Scheme != "http") {
			return errors.New("URL продукта должен быть адресом http или https")
		}
	}
	if c.Point != nil && (c.Point.X < 0 || c.Point.X > 1 || c.Point.Y < 0 || c.Point.Y > 1) {
		return errors.New("координаты пина должны быть в диапазоне от 0 до 1")
	}
	return nil
}

type Comment struct {
	ID           string `json:"id"`
	Author       string `json:"author"`
	Text         string `json:"text"`
	CreatedAt    string `json:"createdAt"`
	AttachmentID string `json:"attachmentId,omitempty"`
}

type Thread struct {
	ID        string        `json:"id"`
	Status    string        `json:"status"`
	Context   DefectContext `json:"context"`
	CreatedAt string        `json:"createdAt"`
	Comments  []Comment     `json:"comments"`
}
