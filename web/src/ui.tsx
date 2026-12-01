import { useState, type FormEvent, type InputHTMLAttributes, type ReactNode } from 'react';

/** A form that shows what went wrong and cannot be submitted twice. */
export function Form({
  submit,
  label,
  done,
  clear = false,
  children,
}: {
  submit: (values: Record<string, string>) => Promise<unknown>;
  label: string;
  done?: string;
  /** Empty the fields after success. */
  clear?: boolean;
  children: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; failed: boolean } | null>(null);
  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form)) as Record<string, string>;
    setBusy(true);
    setMessage(null);
    try {
      await submit(values);
      if (clear) form.reset();
      if (done) setMessage({ text: done, failed: false });
    } catch (error) {
      setMessage({ text: (error as Error).message, failed: true });
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={onSubmit} onChange={() => message && !message.failed && setMessage(null)}>
      {children}
      {message && (
        <p className={message.failed ? 'error' : 'success'} role="status">
          {message.text}
        </p>
      )}
      <button className="button primary" disabled={busy}>
        {label}
      </button>
    </form>
  );
}

export function Field({
  label,
  hint,
  ...input
}: { label: string; hint?: string; name: string } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label>
      {label}
      <input required autoCapitalize="none" spellCheck={false} {...input} />
      {hint && <small>{hint}</small>}
    </label>
  );
}

/** A button that must be pressed twice, for things that cannot be undone. */
export function ConfirmButton({
  label,
  confirm,
  onConfirm,
}: {
  label: string;
  confirm: string;
  onConfirm: () => void;
}) {
  const [asking, setAsking] = useState(false);
  return (
    <button
      type="button"
      className={asking ? 'button small danger' : 'button small'}
      onBlur={() => setAsking(false)}
      onClick={() => {
        if (!asking) return setAsking(true);
        setAsking(false);
        onConfirm();
      }}
    >
      {asking ? confirm : label}
    </button>
  );
}
