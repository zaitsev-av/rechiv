export interface FolderSettings {
  autoRecord?: boolean;
  livePanel?: boolean;
  autoSummary?: boolean;
  titleTemplate?: string;
  retentionDays?: number;
  /** Пусто — шаблон по умолчанию из настроек приложения. */
  summaryTemplate?: string;
}

export interface Folder {
  parentId?: string;
  settings?: FolderSettings;
  id: string;
  name: string;
  color: number;
  rules: { url: string }[];
}

export interface SessionInfo {
  folderId?: string;
  folderByRule?: boolean;
  callKey?: string;
  sessionId: string;
  status: "recording" | "suspended" | "processing" | "completed" | "error";
  callUrl: string;
  title?: string;
  titleAuto?: boolean;
  topic?: string;
  createdAt: string;
  finishedAt: string | null;
  participants: Participant[];
  chunksCount: number;
  processedChunks?: number;
  failedChunks?: number;
  progress?: number;
  error?: string;
  uploadToken?: string;
  duration?: string;
  /** Автообработка по настройкам папки; pending — desktop ещё делает саммари или тему. */
  autoProcessing?: {
    pending?: boolean;
    summaryReady?: boolean;
    summaryFailed?: boolean;
    topicFailed?: boolean;
  };
  /** Саммари по кнопке: desktop делает его сам, страница только следит. */
  summaryJob?: SummaryJob;
  /** Только в ответе на создание: папка просит показать live-панель. */
  livePanel?: boolean;
}

export interface SummaryJob {
  running?: boolean;
  error?: string;
}

export interface Participant {
  speakerId: string;
  name: string | null;
}

export interface Segment {
  speaker: string;
  speakerId: string;
  start: string;
  end: string;
  text: string;
  error?: boolean;
}

export interface TranscriptResult {
  sessionId: string;
  date: string;
  callUrl: string;
  recordingStarted: string;
  duration: string;
  participants: Participant[];
  segments: Segment[];
}

export interface LiveTranscriptResult extends TranscriptResult {
  status: SessionInfo["status"];
  isFinal: boolean;
  processedChunks: number;
  totalChunks: number;
}

export interface StreamInfo {
  streamId: string;
  speakerId: string;
  kind: "local" | "remote";
}

export type RecordingState = "idle" | "detecting" | "recording" | "suspended";

export interface SummaryResult {
  editedAt?: string;
  content: string;
  createdAt: string;
  model: string;
  chunked: boolean;
  templateId?: string;
  /** Название шаблона на момент генерации. */
  templateName?: string;
}

export interface SummaryTemplate {
  id: string;
  name: string;
  prompt: string;
  builtIn: boolean;
  /** Встроенный шаблон отличается от исходного. */
  modified: boolean;
}

export interface SummaryTemplateList {
  defaultId: string;
  templates: SummaryTemplate[];
}

export interface VadTimelineEvent {
  at: number;
  active: string[];
}

export interface VadParticipant {
  participantId: string;
  name: string;
}

/** Поток событий, а не поле участника: важно состояние на момент реплики. */
export interface VadMicEvent {
  at: number;
  unmuted: string[];
}

export interface VadTimeline {
  localParticipantId: string;
  participants: VadParticipant[];
  events: VadTimelineEvent[];
  micEvents: VadMicEvent[];
}
