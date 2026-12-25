export type Role = 'fan' | 'admin';

export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
  created_at?: string;
}

export type MatchStatus = 'upcoming' | 'live' | 'completed';

export interface Match {
  id: string;
  title: string;
  team_a: string;
  team_b: string;
  overs_per_innings: number;
  status: MatchStatus;
  current_innings: number;
  generation: number;
  next_seq: number;
  target_runs: number | null;
  created_at: string;
}

export type ExtraType = 'wide' | 'no-ball' | 'bye' | 'leg-bye' | 'none';

export interface Ball {
  id: string;
  match_id: string;
  generation: number;
  seq: number;
  innings: number;
  over: number; // mapped from over_num
  ball_in_over: number;
  batter: string;
  non_striker: string;
  bowler: string;
  runs_bat: number;
  extras: number;
  extra_type: ExtraType;
  wicket: boolean;
  wicket_kind: string | null;
  player_out: string | null;
  legal: boolean;
  commentary: string | null;
  created_at: string;
}

export interface BatterLine {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  out: boolean;
  dismissal?: string;
}

export interface BowlerLine {
  name: string;
  overs: string;
  legalBalls: number;
  runs: number;
  wickets: number;
  economy: number;
}

export interface InningsScore {
  innings: number;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  extras: number;
  fours: number;
  sixes: number;
  batters: BatterLine[];
  bowlers: BowlerLine[];
  currentOverBalls: Ball[];
  currentOverNumber: number;
  overRuns: Record<number, number>;
}

export type Bucket = '0-5' | '6-10' | '11+';

export interface Prediction {
  id: string;
  match_id: string;
  generation: number;
  user_id: string;
  innings: number;
  over: number;
  bucket: Bucket;
  points: number | null;
  scored_at: string | null;
  created_at: string;
}

export interface LeaderboardEntry {
  user_id: string;
  name: string;
  total_points: number;
  predictions_count: number;
  first_prediction_at: string;
}

export interface ChatMessage {
  id: string;
  match_id: string;
  user_id: string;
  user_name: string;
  text: string;
  created_at: string;
}

export interface InningsSummary {
  id: string;
  match_id: string;
  generation: number;
  innings: number;
  summary: string;
  highlights: string[];
  created_at: string;
}

export type WsMessage =
  | ({ type: 'ball' } & Ball)
  | { type: 'commentary'; matchId: string; seq: number; text: string }
  | { type: 'leaderboard'; matchId: string; leaderboard: LeaderboardEntry[] }
  | { type: 'chat'; matchId: string; message: ChatMessage }
  | { type: 'over_locked'; matchId: string; innings: number; over: number }
  | { type: 'innings_summary'; matchId: string; summary: InningsSummary }
  | { type: 'match_reset'; matchId: string; generation: number };
