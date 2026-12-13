export interface AnalyzeMeetingRequest {
  version: string;
}

export interface TaskFields {
  title: string;
  description: string;
  assignee: string;
  dueDate: string;
  status: 'todo' | 'doing' | 'review' | 'done';
  priority: 'low' | 'normal' | 'high';
  tag: string;
  storyPoints: number | null;
}

export interface AnalysisNotes {
  summary: string;
  decisions: string[];
  actionItems: string[];
  keywords: string[];
}

export interface ModelAnalysisInput {
  meeting: { title: string; date: string; timezone: 'Asia/Seoul' };
  messages: { id: string; author: string; text: string }[];
  tasks: (TaskFields & { id: string })[];
}

export type ProposalKind = 'create' | 'update' | 'complete';

export interface ModelAnalysisResult extends AnalysisNotes {
  proposals: {
    kind: ProposalKind;
    taskId: string | null;
    changes: { field: keyof TaskFields; value: string | number | null }[];
    evidence: { messageId: string; quote: string };
  }[];
}

export interface AnalysisProposal {
  id: string;
  kind: ProposalKind;
  taskId: string | null;
  taskVersion: string | null;
  before: TaskFields | null;
  after: TaskFields;
  evidence: string;
}

export interface AnalysisResponse extends AnalysisNotes {
  id: string;
  meetingId: string;
  meetingVersion: string;
  engine: 'sample' | 'gemini' | 'chrome';
  proposals: AnalysisProposal[];
}
