import type {
  AnalysisResponse,
  TaskFields,
} from '../analyses/analysis.contract';

// The prototype uses the same validation and approval rules in both modes.
export interface RecordData {
  id: string;
  [key: string]: unknown;
}

export interface Snapshot {
  meetings: RecordData[];
  tasks: RecordData[];
  history: RecordData[];
}

export interface AnalysisData extends RecordData {
  meetingId: string;
}

interface WorkspaceAdapter {
  snapshot(): Promise<Snapshot>;
  saveMeeting(
    id: string | null,
    data: unknown,
    version?: string,
  ): Promise<{ meetingId: string; snapshot: Snapshot }>;
  deleteMeeting(id: string, version: string): Promise<Snapshot>;
  saveTask(
    id: string | null,
    data: unknown,
    version?: string,
  ): Promise<Snapshot>;
  deleteTask(id: string, version: string): Promise<Snapshot>;
  analyze(
    id: string,
    version: string,
  ): Promise<Omit<AnalysisResponse, 'engine'>>;
  resolve(id: string, input: unknown): Promise<Snapshot>;
}

interface WorkspaceStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

interface WorkspaceModule {
  PROJECT: string;
  KEY: string;
  WorkspaceError: typeof Error;
  taskDefaults: TaskFields;
  validateTask(input: unknown): TaskFields;
  validateAnalysis(
    input: unknown,
    meeting: RecordData,
    tasks: RecordData[],
  ): Omit<AnalysisResponse, 'engine'>;
  makeLocal(
    storage: WorkspaceStorage | null,
    locks: null,
    analysis?: AnalysisData,
  ): WorkspaceAdapter;
}

// Nest's compiled project modules live in backend/dist/projects.
export const workspace =
  require('../../../frontend/workspace.js') as WorkspaceModule;
