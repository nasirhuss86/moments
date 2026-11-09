import { del, get, patch, post } from './api';

export type AutomationSourceType = 'yt-dlp' | 'torrent' | 'direct';
export type AutomationOutputMode = 'original' | 'audio_mp3' | 'video_best';

export interface AutomationConfig {
  sourceType: AutomationSourceType;
  outputMode: AutomationOutputMode;
  embedMetadata: boolean;
  includeSubtitles: boolean;
}

export interface AutomationItem {
  id: string;
  name: string;
  config: AutomationConfig;
  hasCookies: boolean;
  enabled: boolean;
  apiKeyPrefix: string;
  apiKeyRevoked: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface AutomationJobItem {
  id: string;
  automationId: string;
  automationName: string;
  jobName: string;
  category: string;
  label: string;
  sourceUrl: string;
  resume: boolean;
  status: 'queued' | 'running' | 'done' | 'failed' | 'cancelled';
  stage: string | null;
  stageNum: number;
  totalStages: number;
  progress: number;
  uploadPct: number;
  detail: string | null;
  results: { itemId: string; name: string; size: number }[];
  error: string | null;
  createdAt: number;
  updatedAt: number;
  heartbeatAt: number | null;
}

/** Set when the runner or Colab keeper finds that saved cookies stopped working; cleared by saving new cookies. */
export interface CookieReauthStatus {
  reauthRequired: boolean;
  reauthReason: string | null;
  reauthAt: number | null;
}

export interface AutomationData {
  runnerOnline: boolean;
  colabRunnerOnline: boolean;
  colabConfigured: boolean;
  colabRuntimeState: 'running' | 'stopped';
  isAdmin: boolean;
  colabSettings: {
    configured: boolean;
    notebookUrl: string;
    runtimeState: 'running' | 'stopped';
    cookieCount: number;
    updatedAt: number | null;
  } & CookieReauthStatus | null;
  youtubeCookies: {
    configured: boolean;
    cookieCount: number;
    updatedAt: number | null;
  } & CookieReauthStatus | null;
  automations: AutomationItem[];
  jobs: AutomationJobItem[];
}

export const fetchAutomations = () => get<AutomationData>('/automations');
export const saveColabSettings = (notebookUrl: string, cookiesJson?: string) =>
  post<{ ok: boolean; configured: boolean; notebookUrl: string; cookieCount: number; updatedAt: number }>('/automations/colab-settings', { notebookUrl, cookiesJson });
export const setColabRuntimeState = (runtimeState: 'running' | 'stopped') =>
  post<{ ok: boolean; runtimeState: 'running' | 'stopped' }>('/automations/colab-runtime', { runtimeState });
export const deleteColabSettings = () => del<{ ok: boolean }>('/automations/colab-settings');
export const saveYoutubeCookies = (cookiesText: string) =>
  post<{ ok: boolean; configured: boolean; cookieCount: number; updatedAt: number }>('/automations/youtube-cookies', { cookiesText });
export const deleteYoutubeCookies = () => del<{ ok: boolean }>('/automations/youtube-cookies');
export const fetchColabSetupToken = () => get<{ apiUrl: string; token: string }>('/automations/colab-setup-token');

export function createAutomation(input: {
  name: string;
  sourceType: AutomationSourceType;
  outputMode: AutomationOutputMode;
  embedMetadata: boolean;
  includeSubtitles: boolean;
  cookiesText?: string;
  apiKey: string;
}) {
  return post<{ ok: boolean; automation: AutomationItem }>('/automations', input);
}

export function updateAutomation(id: string, input: {
  name: string;
  sourceType: AutomationSourceType;
  outputMode: AutomationOutputMode;
  embedMetadata: boolean;
  includeSubtitles: boolean;
  cookiesText?: string;
  clearCookies?: boolean;
}) {
  return patch(`/automations/${id}`, input);
}

export const deleteAutomation = (id: string) => del(`/automations/${id}`);
export const queueAutomationJob = (id: string, sourceUrl: string, jobName: string, category: string, label: string) => post(`/automations/${id}/jobs`, { sourceUrl, jobName, category, label });
export const resumeAutomationJob = (id: string) => post(`/automations/jobs/${id}/resume`);
export const cancelAutomationJob = (id: string) => post(`/automations/jobs/${id}/cancel`);
export const deleteAutomationJob = (id: string) => del(`/automations/jobs/${id}`);
