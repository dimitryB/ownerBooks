export type AccountType =
  | 'asset'
  | 'liability'
  | 'equity'
  | 'income'
  | 'expense'
  | 'transfer';

export type CustomAccountType = 'liability' | 'equity' | 'income' | 'expense';

export type SourceAccountType = 'checking' | 'savings' | 'credit-card';

export type NormalBalance = 'debit' | 'credit';

export type ReportSection =
  | 'assets'
  | 'liabilities'
  | 'equity'
  | 'revenue'
  | 'expenses'
  | 'none';

export interface Account {
  id: string;
  name: string;
  type: AccountType;
  normalBalance: NormalBalance;
  reportSection: ReportSection;
  taxCategory?: string;
  sourceAccountType?: SourceAccountType;
}

export interface CustomAccount {
  id: string;
  name: string;
  type: CustomAccountType;
}

export interface Transaction {
  id: string;
  importBatchId: string;
  sourceFile: string;
  sourceRow: number;
  date: string;
  description: string;
  amount: number;
  sourceAccountId?: string;
  accountId?: string;
  transferMatchId?: string;
  externalAccountName?: string;
  externalType?: string;
  raw: Record<string, string>;
  createdAt: string;
  updatedAt: string;
}

export interface ImportBatch {
  id: string;
  filename: string;
  importedAt: string;
  rowCount: number;
}

export interface CompanySettings {
  companyName: string;
  taxYearStartMonth: number;
  openingBalances: Record<string, number>;
  accountNameOverrides: Record<string, string>;
  customAccounts: CustomAccount[];
}

export interface FiscalYearFilter {
  year: number;
}

export interface ReportRow {
  accountId: string;
  accountName: string;
  amount: number;
}

export interface ProfitAndLossReport {
  year: number;
  revenue: ReportRow[];
  expenses: ReportRow[];
  totalRevenue: number;
  totalExpenses: number;
  netIncome: number;
  uncategorizedTotal: number;
  uncategorizedCount: number;
}

export interface BalanceSheetReport {
  year: number;
  assets: ReportRow[];
  liabilities: ReportRow[];
  equity: ReportRow[];
  currentYearNetIncome: number;
  uncategorizedTotal: number;
  uncategorizedCount: number;
  unmatchedTransferCount: number;
  unmatchedTransferTotal: number;
  totalAssets: number;
  totalLiabilities: number;
  totalEquity: number;
  balanceCheck: number;
}

export interface ParsedCsv {
  headers: string[];
  rows: Record<string, string>[];
}

export interface ColumnMapping {
  date?: string;
  description?: string;
  amount?: string;
  debit?: string;
  credit?: string;
  balance?: string;
}

export interface NormalizedCsvRow {
  sourceRow: number;
  date: string;
  description: string;
  amount: number;
  externalAccountName?: string;
  externalType?: string;
  raw: Record<string, string>;
}

export interface CsvValidationIssue {
  sourceRow: number;
  message: string;
}

export interface CsvImportPreview {
  rows: NormalizedCsvRow[];
  issues: CsvValidationIssue[];
}
