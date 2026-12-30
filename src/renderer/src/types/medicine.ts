export interface Medicine {
  id: string;
  name: string;
  mg?: number | null;
  price: number;
  type: string;
  /** Gloves, syringes and the like: sold, not prescribed. */
  surgical?: boolean;
  createdAt: string;
  updatedAt: string;
}
