"use client";
import { useState } from "react";
import { WhatsAppConfig, whatsAppService } from "@/lib/api";

export const renewalDefaults: Partial<WhatsAppConfig> = {
  renewal_enabled: false, renewal_send_time: "10:30", renewal_skip_sundays: true,
  renewal_skip_holidays: true, renewal_holidays: [], renewal_stages: [30, 15, 7, 2, 0],
  renewal_daily_cap: 100, renewal_language: "en",
  renewal_template_names: {
    "30": "policy_renewal_reminder_30d",
    "15": "policy_renewal_reminder_15d",
    "7": "policy_renewal_reminder_7d",
    "2": "policy_renewal_reminder_2d",
    "0": "policy_renewal_reminder_0d",
  },
};
const stages = [[30, "Awareness & NCB review"], [15, "Quotation & comparison"],
  [7, "Urgent follow-up"], [2, "Final reminder"], [0, "Expiry-day alert"]] as const;

export function RenewalReminderSettings({ value, onChange, readinessIssues }: {
  value: Partial<WhatsAppConfig>; onChange: (value: Partial<WhatsAppConfig>) => void;
  readinessIssues: string[];
}) {
  const [stage, setStage] = useState(30);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState("");
  const sendTest = async () => {
    setSending(true);
    try { setNotice((await whatsAppService.sendRenewalTest(stage)).message); }
    catch (error: unknown) {
      const detail = error as { response?: { data?: { error?: string } } };
      setNotice(detail.response?.data?.error || "Could not queue test reminder.");
    } finally { setSending(false); }
  };
  return <section className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 space-y-4">
    <h4 className="text-sm font-bold text-slate-900">Automated WhatsApp Renewal Reminders</h4>
    {readinessIssues.length > 0 && <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
      <p className="font-semibold">Saved setup is blocking automatic reminders:</p>
      <ul className="mt-1 list-disc pl-5">{readinessIssues.map(issue => <li key={issue}>{issue}</li>)}</ul>
      <p className="mt-2">Save the missing settings, then run the separate renewal worker and verify Meta template approvals.</p>
    </div>}
    <label className="flex gap-2 items-center text-sm"><input type="checkbox" checked={value.renewal_enabled ?? false}
      onChange={e => onChange({ renewal_enabled: e.target.checked })} />Enable automatic renewal reminders</label>
    <div className="grid sm:grid-cols-2 gap-4 text-xs">
      <label>Preferred daily send time
        <input className="block w-full rounded-lg border bg-white p-2" type="time" step={1}
          value={value.renewal_send_time ?? "10:30"}
          onChange={e => onChange({ renewal_send_time: e.target.value })} />
      </label>
      <label>Daily message safety cap
        <input className="block w-full rounded-lg border bg-white p-2" type="number" min={1} max={1000}
          value={value.renewal_daily_cap ?? 100} onChange={e => onChange({ renewal_daily_cap: Number(e.target.value) })} />
      </label>
      <label className="flex gap-2 items-center"><input type="checkbox" checked={value.renewal_skip_sundays ?? true}
        onChange={e => onChange({ renewal_skip_sundays: e.target.checked })} />Skip Sundays</label>
      <label className="flex gap-2 items-center"><input type="checkbox" checked={value.renewal_skip_holidays ?? true}
        onChange={e => onChange({ renewal_skip_holidays: e.target.checked })} />Skip configured holidays</label>
      <label>Holiday dates (one YYYY-MM-DD per line)
        <textarea className="block w-full rounded-lg border bg-white p-2" rows={3}
          value={(value.renewal_holidays || []).join("\n")}
          onChange={e => onChange({ renewal_holidays: e.target.value.split("\n") })} />
      </label>
      <label>Approved template language code
        <input className="block w-full rounded-lg border bg-white p-2" value={value.renewal_language ?? "en"}
          onChange={e => onChange({ renewal_language: e.target.value })} />
      </label>
    </div>
    <div className="space-y-2">
      <p className="text-xs font-semibold text-slate-700">Reminder Stages &amp; Meta Template Names</p>
      {stages.map(([days, label]) => {
        const stageKey = String(days);
        const defaultName = renewalDefaults.renewal_template_names?.[stageKey] || `policy_renewal_reminder_${days}d`;
        const templateValue = value.renewal_template_names?.[stageKey] ?? defaultName;
        return (
          <div key={days} className="grid sm:grid-cols-2 gap-2 items-center rounded-lg border border-emerald-200/70 bg-white/80 p-2.5 text-xs">
            <label className="flex gap-2 items-center cursor-pointer">
              <input type="checkbox" checked={value.renewal_stages?.includes(days) ?? true}
                onChange={e => onChange({ renewal_stages: e.target.checked ? [...(value.renewal_stages || []), days] :
                  (value.renewal_stages || []).filter(d => d !== days) })} />
              <span>{days === 0 ? "On expiry day" : `${days} days before expiry`} — {label}</span>
            </label>
            <input
              type="text"
              aria-label={`${days} day template name`}
              className="block w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-blue-500"
              value={templateValue}
              placeholder={defaultName}
              onChange={e => onChange({
                renewal_template_names: {
                  ...(renewalDefaults.renewal_template_names || {}),
                  ...(value.renewal_template_names || {}),
                  [stageKey]: e.target.value,
                },
              })}
            />
          </div>
        );
      })}
    </div>
    <p className="text-xs text-slate-600">Business timezone: backend TIME_ZONE (default Asia/Kolkata). Sends at or after your selected time on the same day. One reminder attempt per phone per day, at most 15 per minute. Renewed and scheduled policies are excluded. Enter holiday dates above.</p>
    <p className="text-xs text-slate-600">Save configuration before testing. The background worker must be running. Tests always use the saved Admin Test Phone and follow the same timing and limits.</p>
    <div className="flex flex-wrap gap-2">
      <select aria-label="Test reminder stage" className="rounded-lg border bg-white p-2 text-xs" value={stage} onChange={e => setStage(Number(e.target.value))}>
        {stages.map(([days]) => <option key={days} value={days}>{days} day template</option>)}
      </select>
      <button type="button" disabled={sending} onClick={sendTest} className="rounded-lg bg-emerald-700 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">
        {sending ? "Queueing…" : "Send Test Reminder"}
      </button>
    </div>
    {notice && <p role="status" className="text-xs text-slate-700">{notice}</p>}
  </section>;
}
