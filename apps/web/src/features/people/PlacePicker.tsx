import { useQuery } from '@tanstack/react-query';
import { Plus, X } from 'lucide-react';
import { useId, useState } from 'react';
import { fieldStyles } from '~/components/ui/Field';
import { useDebounced } from '~/hooks/useDebounced';
import { describeError } from '~/lib/api-error';
import { cx } from '~/lib/cx';
import styles from './LocationDialog.module.css';

export interface PlaceOption {
  id: string;
  name: string;
  hint?: string | null;
}

/**
 * Search-as-you-type picker for a region, city, locality or campus. People add the ones that
 * are missing ("Add “Koramangala”"), so the list grows with the community instead of being a
 * hardcoded gazetteer.
 */
export function PlacePicker({
  label,
  queryKey,
  value,
  onChange,
  search,
  create,
  disabled,
  hint,
  placeholder,
}: {
  label: string;
  /** Distinguishes the cache per kind and parent. */
  queryKey: readonly unknown[];
  value: PlaceOption | null;
  onChange: (value: PlaceOption | null) => void;
  search: (q: string) => Promise<PlaceOption[]>;
  create: (name: string) => Promise<PlaceOption>;
  disabled?: boolean;
  hint?: string;
  placeholder?: string;
}) {
  const id = useId();
  const [text, setText] = useState('');
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const q = useDebounced(text.trim(), 200);
  const results = useQuery({
    queryKey: [...queryKey, q],
    queryFn: () => search(q),
    enabled: !disabled && !value,
  });

  if (value) {
    return (
      <div className={fieldStyles.field}>
        <span className={fieldStyles.label} id={`${id}-label`}>
          {label}
        </span>
        <div className={styles.chosen} aria-labelledby={`${id}-label`}>
          <span>{value.name}</span>
          <button
            type="button"
            className={styles.clear}
            aria-label={`Change ${label.toLowerCase()}`}
            onClick={() => {
              onChange(null);
            }}
            disabled={disabled}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      </div>
    );
  }

  const options = results.data ?? [];
  const typed = text.trim().replace(/\s+/g, ' ');
  const exact = options.some((o) => o.name.toLowerCase() === typed.toLowerCase());

  async function add() {
    setAdding(true);
    setError(null);
    try {
      onChange(await create(typed));
      setText('');
    } catch (e) {
      setError(describeError(e));
    } finally {
      setAdding(false);
    }
  }

  return (
    <div className={fieldStyles.field}>
      <label className={fieldStyles.label} htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        className={fieldStyles.control}
        value={text}
        disabled={disabled}
        placeholder={placeholder}
        autoComplete="off"
        aria-describedby={hint ? `${id}-hint` : undefined}
        onChange={(e) => {
          setText(e.target.value);
        }}
      />
      {hint && (
        <p className={fieldStyles.hint} id={`${id}-hint`}>
          {hint}
        </p>
      )}
      {!disabled && (
        <ul className={styles.options} aria-label={`${label} suggestions`}>
          {results.isError && (
            <li className={styles.optionNote} role="alert">
              {describeError(results.error)}
            </li>
          )}
          {options.map((o) => (
            <li key={o.id}>
              <button
                type="button"
                className={styles.option}
                onClick={() => {
                  onChange(o);
                  setText('');
                }}
              >
                {o.name}
                {o.hint && <span className={styles.optionHint}>{o.hint}</span>}
              </button>
            </li>
          ))}
          {typed.length >= 2 && !exact && !results.isPending && (
            <li>
              <button
                type="button"
                className={cx(styles.option, styles.addOption)}
                onClick={() => void add()}
                disabled={adding}
              >
                <Plus size={16} aria-hidden="true" /> Add “{typed}”
              </button>
            </li>
          )}
          {options.length === 0 && typed.length < 2 && !results.isPending && (
            <li className={styles.optionNote}>Type to search, or add yours.</li>
          )}
        </ul>
      )}
      {error && (
        <p className={fieldStyles.error} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
