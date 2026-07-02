import { useMemo } from 'react';
import type {
  Account,
  CategorizationSuggestion,
  Transaction,
} from '../domain/types';

interface CategorizationReviewProps {
  accounts: Account[];
  transactions: Transaction[];
  suggestions: CategorizationSuggestion[];
  busy: boolean;
  status: string;
  onSuggest: () => Promise<void>;
  onCancel: () => void;
  onApplySuggestion: (suggestion: CategorizationSuggestion) => Promise<unknown>;
  onApplyAllSuggestions: () => Promise<unknown>;
  onRejectSuggestion: (transactionId: string) => void;
}

export default function CategorizationReview({
  accounts,
  transactions,
  suggestions,
  busy,
  status,
  onSuggest,
  onCancel,
  onApplySuggestion,
  onApplyAllSuggestions,
  onRejectSuggestion,
}: CategorizationReviewProps) {
  const accountById = useMemo(
    () => new Map(accounts.map((account) => [account.id, account])),
    [accounts],
  );
  const transactionById = useMemo(
    () =>
      new Map(
        transactions.map((transaction) => [transaction.id, transaction]),
      ),
    [transactions],
  );
  const uncategorizedCount = transactions.filter(
    (transaction) => !transaction.accountId,
  ).length;
  const sortedSuggestions = [...suggestions]
    .filter((suggestion) => transactionById.has(suggestion.transactionId))
    .sort(
      (first, second) =>
        second.confidence - first.confidence ||
        first.source.localeCompare(second.source),
    );

  return (
    <section className="card">
      <div className="section-heading">
        <div>
          <h2>Automatic Categorization</h2>
          <p>
            Learned rules run first. Ollama can suggest categories for remaining
            uncategorized rows when it is enabled in Settings.
          </p>
        </div>
        <div className="inline-actions">
          <button
            type="button"
            onClick={() => void onSuggest()}
            disabled={busy || uncategorizedCount === 0}
          >
            {busy ? 'Suggesting…' : `Suggest ${uncategorizedCount} uncategorized`}
          </button>
          {busy && (
            <button type="button" className="secondary" onClick={onCancel}>
              Cancel
            </button>
          )}
        </div>
      </div>

      {status && <p className="hint">{status}</p>}

      {sortedSuggestions.length > 0 && (
        <>
          <div className="actions-row">
            <button
              type="button"
              onClick={() => void onApplyAllSuggestions()}
              disabled={busy}
            >
              Accept all suggestions
            </button>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Description</th>
                  <th className="amount">Amount</th>
                  <th>Suggestion</th>
                  <th>Confidence</th>
                  <th>Reason</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {sortedSuggestions.map((suggestion) => {
                  const transaction = transactionById.get(suggestion.transactionId);
                  if (!transaction) {
                    return null;
                  }

                  return (
                    <tr key={suggestion.transactionId}>
                      <td>{transaction.date}</td>
                      <td>{transaction.description}</td>
                      <td className="amount">
                        {transaction.amount.toFixed(2)}
                      </td>
                      <td>
                        {accountById.get(suggestion.accountId)?.name ??
                          suggestion.accountId}
                        <span className="pill">{suggestion.source}</span>
                      </td>
                      <td>{Math.round(suggestion.confidence * 100)}%</td>
                      <td>{suggestion.reason}</td>
                      <td>
                        <div className="inline-actions">
                          <button
                            type="button"
                            onClick={() => void onApplySuggestion(suggestion)}
                            disabled={busy}
                          >
                            Accept
                          </button>
                          <button
                            type="button"
                            className="secondary"
                            onClick={() =>
                              onRejectSuggestion(suggestion.transactionId)
                            }
                            disabled={busy}
                          >
                            Reject
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
