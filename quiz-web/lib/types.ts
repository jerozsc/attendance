export type OptionKey = 'A' | 'B' | 'C' | 'D';

export type ActivityStatus = 'waiting' | 'counting' | 'reviewing';

export interface QuestionOption {
  key: OptionKey;
  text: string;
}

export interface HostQuestion {
  id: string;
  group_id: string;
  content: string;
  options: QuestionOption[];
  correct_option: OptionKey;
  created_at: string;
  published_at: string | null;
  round_position: number | null;
  answer_count: number;
  correct_count: number;
}

export interface HostGroup {
  id: string;
  name: string;
  position: number;
  question_count: number;
}

export interface HostActivity {
  status: ActivityStatus;
  current_question_id: string | null;
  countdown_end: string | null;
  duration_seconds: number;
  prize_pool: number;
  prize_configured: boolean;
  revealed_at: string | null;
  updated_at: string;
}

export interface HostDashboard {
  server_now: string;
  activity: HostActivity;
  groups: HostGroup[];
  questions: HostQuestion[];
}

export interface RoundSummaryParticipant {
  id: string;
  name: string;
  department: string;
  employee_no: string;
}

export interface RoundSummary {
  question_count: number;
  qualified_count: number;
  prize_pool: number;
  per_person_amount: number;
  participants: RoundSummaryParticipant[];
}

export interface ParticipantProfile {
  id: string;
  department: string;
  name: string;
  employee_no: string;
  revive_cards: number;
  eliminated: boolean;
}

export interface PlayQuestion {
  id: string;
  content: string;
  options: QuestionOption[];
  position: number;
  total_questions: number;
}

export interface PlayAnswer {
  selected_option: OptionKey;
  submitted_at: string;
  is_correct: boolean | null;
}

export interface PlaySelection {
  selected_option: OptionKey;
  selected_at: string;
}

export interface PlayReview {
  correct_option: OptionKey;
  total_count: number;
  option_counts: Record<string, number>;
}

export interface PlaySettlement extends RoundSummary {
  settled_at: string;
}

export interface PlayState {
  server_now: string;
  activity: {
    status: ActivityStatus;
    current_question_id: string | null;
    countdown_end: string | null;
    duration_seconds: number;
    revealed_at: string | null;
  };
  me: ParticipantProfile | null;
  question: PlayQuestion | null;
  my_answer: PlayAnswer | null;
  my_selection: PlaySelection | null;
  review: PlayReview | null;
  settlement: PlaySettlement | null;
  registration_open: boolean;
}

export interface HistoryRecord {
  answer_id: string;
  question_id: string;
  question_no: number;
  selected_option: OptionKey;
  selected_content: string;
  is_correct: boolean | null;
  submitted_at: string;
}

export type ActionError = { ok: false; error: string };
export type ActionResult<T = HostDashboard> = { ok: true; data: T } | ActionError; 
