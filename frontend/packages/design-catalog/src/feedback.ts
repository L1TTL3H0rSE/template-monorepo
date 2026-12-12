export function feedbackSource(value?: string) {
  if (!value || !URL.canParse(value)) {
    return;
  }
  const url = new URL(value);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password
  ) {
    return;
  }
  let path;
  try {
    path = decodeURIComponent(url.pathname);
  } catch {
    return;
  }
  if (
    /password|credential|secret|oauth|api[-_]?key|authorization|access[-_]?token|reset[-_]?token|[a-z0-9_-]{40,}/iu.test(
      path,
    )
  ) {
    return;
  }
  return url.origin + url.pathname;
}

export interface FeedbackContext {
  url?: string;
  appBuildId?: string;
  screen?: string;
  state?: string;
  viewport: { width: number; height: number };
  element?: string;
  selector?: string;
  /** Координаты внутри viewport, каждая в диапазоне от 0 до 1. */
  point?: { x: number; y: number };
  scroll?: { x: number; y: number };
  showcaseRevision: string;
  frame: string;
  fixture?: string;
  side: "html" | "vue";
  mode?: string;
}

export function feedbackFrame(context: FeedbackContext) {
  return context.mode === "product" && context.screen
    ? context.screen
    : context.frame;
}

export type FeedbackStatus = "open" | "in-progress" | "resolved";

interface Message {
  author: string;
  text: string;
}

export interface FeedbackComment extends Message {
  id: string;
  createdAt: string;
  attachmentId?: string;
}

export interface FeedbackThread {
  id: string;
  status: FeedbackStatus;
  context: FeedbackContext;
  createdAt: string;
  comments: FeedbackComment[];
}

export function createFeedbackClient(apiBase: string) {
  function url(path: string) {
    return apiBase.replace(/\/+$/u, "") + path;
  }

  async function request<T>(path: string, options?: RequestInit): Promise<T> {
    const response = await fetch(url(path), {
      ...options,
      credentials: "same-origin",
    });
    if (!response.ok) {
      const fallback = `Сервис обратной связи вернул ошибку ${response.status}.`;
      const body = (await response.json().catch(() => undefined)) as
        { error?: string } | undefined;
      throw new Error(body?.error || fallback);
    }
    return (await response.json()) as T;
  }

  function post<T>(
    path: string,
    payload: Message,
    key: string,
    screenshot?: Blob,
  ) {
    const headers: Record<string, string> = { "Idempotency-Key": key };
    if (screenshot) {
      const body = new FormData();
      body.append("payload", JSON.stringify(payload));
      body.append("screenshot", screenshot, "feedback.png");
      return request<T>(path, { method: "POST", headers, body });
    }
    headers["Content-Type"] = "application/json";
    return request<T>(path, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    });
  }

  return {
    list(revision: string, filter: { frame?: string; state?: string } = {}) {
      const query = new URLSearchParams({ revision });
      if (filter.frame) {
        query.set("frame", filter.frame);
      }
      if (filter.state) {
        query.set("state", filter.state);
      }
      return request<FeedbackThread[]>(`/threads?${query}`);
    },
    thread(id: string) {
      return request<FeedbackThread>(`/threads/${encodeURIComponent(id)}`);
    },
    create(
      payload: Message & { context: FeedbackContext },
      key: string,
      screenshot?: Blob,
    ) {
      return post<FeedbackThread>("/threads", payload, key, screenshot);
    },
    comment(id: string, payload: Message, key: string, screenshot?: Blob) {
      return post<FeedbackComment>(
        `/threads/${encodeURIComponent(id)}/comments`,
        payload,
        key,
        screenshot,
      );
    },
    setStatus(id: string, status: FeedbackStatus) {
      return request<FeedbackThread>(`/threads/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
    },
    attachmentUrl(id: string) {
      return url(`/attachments/${encodeURIComponent(id)}`);
    },
  };
}
