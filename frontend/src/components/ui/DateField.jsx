import { useEffect, useState } from 'react';
import TextField from './TextField';
import { isoToDisplay, parseDisplayDate } from '../../utils/format';

/**
 * Date input in Indian format (DD/MM/YYYY). A plain text field is used on purpose: the browser's own
 * date picker shows the device's locale format, which may be MM/DD/YYYY.
 *
 * Props: value (ISO "YYYY-MM-DD" or null), onChange(iso | null) — called only with a valid date or null,
 * onInvalid(message | null) — tells the parent the text is not a valid date yet, error (from the parent).
 */
export default function DateField({ id, label, value, onChange, onInvalid, error, hint, ...rest }) {
  const [text, setText] = useState(isoToDisplay(value));
  const [ownError, setOwnError] = useState(null);

  // Follow outside changes (e.g. "Clear filters", reload after save) unless the user is mid-typing the same date.
  useEffect(() => {
    if (parseDisplayDate(text).value !== (value || null)) {
      setText(isoToDisplay(value));
      setOwnError(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  function commit(t) {
    const r = parseDisplayDate(t);
    setOwnError(r.error || null);
    onInvalid?.(r.error || null);
    if (!r.error && r.value !== (value || null)) onChange(r.value);
  }

  return (
    <TextField
      id={id}
      label={label}
      value={text}
      placeholder="DD/MM/YYYY"
      inputMode="numeric"
      autoComplete="off"
      maxLength={10}
      hint={hint}
      error={error || ownError}
      onChange={(e) => {
        setText(e.target.value);
        if (ownError) setOwnError(null);
        // Commit as soon as a complete date is typed, so filters apply without leaving the field.
        if (/^\d{1,2}[/.-]\d{1,2}[/.-]\d{4}$/.test(e.target.value.trim()) || e.target.value.trim() === '') commit(e.target.value);
      }}
      onBlur={() => commit(text)}
      {...rest}
    />
  );
}
