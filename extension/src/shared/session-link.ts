import { DESKTOP_URL } from "./config";
import { formatDateTime } from "./utils";

/** Полный адрес приложения, а не текущей вкладки: страница могла открыться из расширения. */
export function sessionUrl(sessionId: string): string {
  return new URL(
    `/transcript.html?sessionId=${encodeURIComponent(sessionId)}`,
    DESKTOP_URL,
  ).toString();
}

/** Одна строка для заметок и агента: id созвона — в самой ссылке. */
export function sessionClipboardText(session: {
  sessionId: string;
  title?: string;
  createdAt: string;
}): string {
  const { date, time } = formatDateTime(new Date(session.createdAt));
  const title = session.title || "Без названия";
  return `Созвон Rechiv «${title}», ${date} ${time} — ${sessionUrl(session.sessionId)}`;
}
