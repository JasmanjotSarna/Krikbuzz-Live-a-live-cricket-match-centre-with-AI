export type Role = 'fan' | 'admin';

export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
}

export interface Match {
  id: string;
  title: string;
  team_a: string;
  team_b: string;
  overs_per_innings: number;
  status: 'upcoming' | 'live' | 'completed';
  current_innings: number;
  generation: number;
  target_runs: number | null;
}

export type ExtraType = 'wide' | 'no-ball' | 'bye' | 'leg-bye' | 'none';

export interface Ball {
  id: string;
  match_id: string;
  generation: number;
  seq: number;
  innings: number;
  over: number;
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

export type Bucket = '0-5' | '6-10' | '11+';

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

export type ConnectionState = 'live' | 'reconnecting' | 'offline';
