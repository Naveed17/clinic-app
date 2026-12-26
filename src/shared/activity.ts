/** One line of the admin's Activity Log. */
export interface ActivityRow {
  id: string;
  at: string;
  /** Empty when nobody was logged in, or the app did it by itself. */
  who: string;
  area: string;
  title: string;
  text: string;
}

export interface ActivityInput {
  /** YYYY-MM-DD, both days included. */
  from: string;
  to: string;
  search?: string;
  area?: string;
  userId?: string;
  page: number;
  perPage: number;
}

export interface ActivityPage {
  rows: ActivityRow[];
  total: number;
  /** Everybody with an entry in this period. */
  people: Array<{ id: string; name: string }>;
  areas: string[];
}
