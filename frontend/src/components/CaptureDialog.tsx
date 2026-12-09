import { useRestoreFocus } from "./useRestoreFocus";
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import type { CaptureResult } from "../mygo";
import { api } from "../api";
import { CONTENT_TYPES, errorMessage } from "../format";

type Props = {
  onClose: () => void;
  onCaptured: (result: CaptureResult) => void;
};

export function CaptureDialog({ onClose, onCaptured }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  useRestoreFocus();
  const urlInput = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState("");
  const [contentType, setContentType] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const node = dialog.current;
    if (node && !node.open) {
      node.showModal();
      urlInput.current?.focus();
    }
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) {
      return;
    }
    if (!url.trim()) {
      setError("Enter a URL to capture.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      onCaptured(await api.captureURL(url.trim(), contentType));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function choosePDF() {
    if (busy) {
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await api.importPDF(contentType);
      if (result.canceled) {
        setBusy(false);
        return;
      }
      onCaptured(result);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="capture-dialog"
      aria-labelledby="capture-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) {
          onClose();
        }
      }}
      onClick={(event) => {
        if (event.target === dialog.current && !busy) {
          onClose();
        }
      }}
    >
      <form onSubmit={submit} className="capture-form">
        <div className="dialog-head">
          <div>
            <p className="eyebrow">Add to Inbox</p>
            <h2 id="capture-title">Capture</h2>
          </div>
          <button
            type="button"
            className="icon-button"
            onClick={onClose}
            disabled={busy}
            aria-label="Close capture"
          >
            ×
          </button>
        </div>

        <label className="field">
          <span>URL</span>
          <input
            ref={urlInput}
            type="text"
            inputMode="url"
            placeholder="https://example.com/article"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            disabled={busy}
            aria-invalid={error ? "true" : "false"}
          />
        </label>

        <label className="field">
          <span>Type</span>
          <select
            value={contentType}
            onChange={(event) => setContentType(event.target.value)}
            disabled={busy}
          >
            {CONTENT_TYPES.map((choice) => (
              <option key={choice.value} value={choice.value}>
                {choice.label}
              </option>
            ))}
          </select>
        </label>

        {error && (
          <p className="field-error" role="alert">
            {error}
          </p>
        )}

        <p className="dialog-hint">
          Reader stores the fetched original and normalized text locally. It does
          not bypass paywalls or sign-in walls.
        </p>

        <div className="dialog-actions">
          <button type="button" className="secondary" onClick={choosePDF} disabled={busy}>
            {busy ? "Working…" : "Choose PDF…"}
          </button>
          <span className="spacer" />
          <button type="button" className="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={busy} aria-busy={busy}>
            {busy ? "Capturing…" : "Capture"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
