import { Deposit } from '../entities/deposit.entity';

export interface PaginatedDepositsResponse {
  items: Deposit[];
  total: number;
  page: number;
  limit: number;
  hasMore: boolean;
  /** Fonds validé de toute la tontine, compris dans le solde. */
  fundTotal: number;
}
