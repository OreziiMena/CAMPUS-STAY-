"use client";

import { useEffect, useRef, useState } from "react";
import { continuePushBroadcastAction, getPushBroadcastAction, startPushBroadcastAction } from "@/app/actions/admin";
import { pushBroadcastDestinations, type PushBroadcastDraft, type PushBroadcastProgress } from "@/lib/push-types";
import styles from "./PushBroadcastPanel.module.css";

export default function PushBroadcastPanel() {
  const [draft, setDraft] = useState<PushBroadcastDraft>({ title: "", body: "", url: "/marketplace" });
  const [campaign, setCampaign] = useState<PushBroadcastProgress | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const mounted = useRef(false);
  const running = useRef(false);

  useEffect(() => {
    mounted.current = true;
    void reload();
    return () => { mounted.current = false; };
  }, []);

  async function reload() {
    setBusy(true);
    setError("");
    try {
      const result = await getPushBroadcastAction();
      if (!mounted.current) return;
      if (!result.success) throw new Error(result.error);
      setCampaign(result.campaign ?? null);
    } catch (cause) {
      if (mounted.current) setError(cause instanceof Error ? cause.message : "Could not load broadcast status.");
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  async function send(existing: PushBroadcastProgress | null) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError("");
    setReviewing(false);
    try {
      let current = existing;
      if (!current) {
        const started = await startPushBroadcastAction(draft);
        if (!started.success || !started.campaign) throw new Error(started.error || "Could not start this broadcast.");
        current = started.campaign;
        if (mounted.current) setCampaign(current);
      }
      while (mounted.current && current.status === "sending") {
        const next = await continuePushBroadcastAction(current.id);
        if (!next.success || !next.campaign) throw new Error(next.error || "Could not continue this broadcast.");
        current = next.campaign;
        if (mounted.current) setCampaign(current);
      }
      if (mounted.current && current.status === "complete") {
        setDraft({ title: "", body: "", url: "/marketplace" });
      }
    } catch (cause) {
      if (mounted.current) setError(cause instanceof Error ? cause.message : "Could not send this broadcast.");
    } finally {
      running.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  const inProgress = campaign?.status === "sending";
  const destination = pushBroadcastDestinations.find(({ value }) => value === draft.url)?.label;

  return (
    <section className={styles.panel} aria-labelledby="push-broadcast-heading">
      <header>
        <h2 id="push-broadcast-heading">Browser notifications</h2>
        <p>Send an announcement to browsers that enabled Marketplace announcements.</p>
      </header>

      {error && (
        <div role="alert" className={styles.actions}>
          <p>{error}</p>
          <button type="button" className="broadcast-secondary-btn" disabled={busy} onClick={reload}>Reload status</button>
        </div>
      )}

      {campaign && (
        <div className={styles.preview} role="status">
          <strong>{campaign.title}</strong>
          <p>{inProgress ? (busy ? "Sending…" : "Paused") : "Complete"} · {campaign.accepted} accepted by push services · {campaign.failed} unsuccessful</p>
          {inProgress && !busy && (
            <button type="button" className="broadcast-submit-btn" onClick={() => send(campaign)}>Continue broadcast</button>
          )}
        </div>
      )}

      {!inProgress && (reviewing ? (
        <div className={styles.preview}>
          <h3>Review push notification</h3>
          <strong>{draft.title.trim()}</strong>
          <p>{draft.body.trim()}</p>
          <p>Opens {destination} on tap.</p>
          <div className={styles.actions}>
            <button type="button" className="broadcast-secondary-btn" onClick={() => setReviewing(false)}>Edit</button>
            <button type="button" className="broadcast-submit-btn" disabled={busy} onClick={() => send(null)}>Send push broadcast</button>
          </div>
        </div>
      ) : (
        <form className={styles.fields} onSubmit={(event) => { event.preventDefault(); setReviewing(true); }}>
          <label>
            <span className="broadcast-field-label">Title</span>
            <input className="broadcast-text-input" value={draft.title} required maxLength={80} onChange={(event) => setDraft({ ...draft, title: event.target.value })} />
          </label>
          <label>
            <span className="broadcast-field-label">Message</span>
            <textarea className="broadcast-textarea-input" value={draft.body} required maxLength={220} rows={3} onChange={(event) => setDraft({ ...draft, body: event.target.value })} />
          </label>
          <label>
            <span className="broadcast-field-label">Open on tap</span>
            <select className="broadcast-text-input-sub" value={draft.url} onChange={(event) => setDraft({ ...draft, url: event.target.value })}>
              {pushBroadcastDestinations.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <button className="broadcast-secondary-btn" type="submit" disabled={busy || !draft.title.trim() || !draft.body.trim()}>Review push notification</button>
        </form>
      ))}
    </section>
  );
}
