// Clients → Broadcast: every client business with an open billing · SMS reminders through Brevo · the status of each SMS
import { useCallback, useEffect, useMemo, useState } from "react";
import SearchCard from "../../components/SearchCard";
import DataTable from "../../components/DataTable";
import Badge from "../../components/Badge";
import Modal from "../../components/Modal";
import SearchSelect from "../../components/SearchSelect";
import ConfirmDialog from "../../components/ConfirmDialog";
import { useToast } from "../../components/Toast";
import { useAuth, apiFetch } from "../../context/AuthContext";
import { usePeriod } from "../../context/PeriodContext";
import "./Broadcast.css";

const TABLE_HEIGHT = "calc(100vh - 330px)";
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const n2 = (v) => (Number(v) || 0).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const when = (v) => {
    if (!v) return "—";
    const [d, t = "00:00"] = String(v).split(/[ T]/);
    const [y, m, day] = d.split("-").map(Number);
    let [h, min] = t.split(":").map(Number);
    const ap = h >= 12 ? "PM" : "AM";
    h = h % 12 || 12;
    return `${MON[m - 1]} ${String(day).padStart(2, "0")} ${y} ${h}:${String(min).padStart(2, "0")} ${ap}`;
};

// SMS has no "opened" (only email can tell that): the furthest it goes is Delivered to the phone
export const SMS_STATUS = {
    queued: ["Queued", "gray"], sent: ["Sent", "blue"], accepted: ["Accepted", "blue"], delivered: ["Delivered", "green"],
    replied: ["Replied", "green"], soft_bounce: ["Soft bounce", "orange"], hard_bounce: ["Hard bounce", "red"], rejected: ["Rejected", "red"],
    blocked: ["Blocked", "red"], unsubscribed: ["Unsubscribed", "red"], skipped: ["Skipped", "orange"], error: ["Not sent", "red"],
};
const statusBadge = (s) => { const [l, t] = SMS_STATUS[s] || [s || "—", "gray"]; return <Badge tone={t}>{l.toUpperCase()}</Badge>; };

const PLACEHOLDERS = [["{client}", "Client name"], ["{first_name}", "First name"], ["{business}", "Business"], ["{amount}", "Bill amount"], ["{periods}", "Periods"], ["{client_num}", "Client #"]];
const render = (tpl, r) => String(tpl || "")
    .replaceAll("{client}", r.client_name || "").replaceAll("{first_name}", r.first_name || r.client_name || "")
    .replaceAll("{business}", r.trade_name || "").replaceAll("{amount}", n2(r.balance))
    .replaceAll("{periods}", (r.periods || []).map((p) => p.period).join(", ") || "your account").replaceAll("{client_num}", r.client_num || "");
// 160 characters per SMS (70 with emoji / special characters)
const segments = (txt) => {
    const uni = /[^\x00-\x7F]/.test(txt);
    const per = uni ? (txt.length > 70 ? 67 : 70) : (txt.length > 160 ? 153 : 160);
    return { n: Math.max(1, Math.ceil(txt.length / per)), per, uni };
};

export default function Broadcast() {
    const { user } = useAuth();
    const { from, to } = usePeriod();
    const notify = useToast();
    const [tab, setTab] = useState("billings");            // billings | messages
    const [query, setQuery] = useState("");
    const [onlyOpen, setOnlyOpen] = useState(true);
    const [rows, setRows] = useState([]);
    const [ready, setReady] = useState(true);
    const [msgs, setMsgs] = useState([]);
    const [msgStatus, setMsgStatus] = useState("");
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [picked, setPicked] = useState({});               // client → true
    const [compose, setCompose] = useState(null);           // [rows]
    const [view, setView] = useState(null);                 // message row
    const [syncing, setSyncing] = useState(false);

    const loadBillings = useCallback(async () => {
        setLoading(true); setError("");
        try {
            const r = await apiFetch(`/broadcast/billings?${new URLSearchParams({ only_open: onlyOpen ? 1 : 0 })}`);
            setRows(r.rows || []); setReady(!!r.ready);
        } catch (e) { setError(e.message || "Couldn't load the billings."); setRows([]); }
        finally { setLoading(false); }
    }, [onlyOpen]);

    const loadMessages = useCallback(async () => {
        setLoading(true); setError("");
        try {
            const p = new URLSearchParams({ from, to });
            if (msgStatus) p.set("status", msgStatus);
            setMsgs(await apiFetch(`/broadcast/messages?${p}`));
        } catch (e) { setError(e.message || "Couldn't load the messages."); setMsgs([]); }
        finally { setLoading(false); }
    }, [from, to, msgStatus]);

    const load = tab === "billings" ? loadBillings : loadMessages;
    useEffect(() => { load(); }, [load, user?.id]);

    const syncStatus = async () => {
        setSyncing(true);
        try {
            const r = await apiFetch("/broadcast/refresh", { method: "POST" });
            notify(r.message || "Statuses updated.");
            await (tab === "billings" ? loadBillings() : loadMessages());
        } catch (e) { notify(e.message || "Couldn't update the statuses.", "error"); }
        finally { setSyncing(false); }
    };

    // one row per CLIENT: its businesses added up (amount, periods, numbers); the last SMS is the newest of them
    const clients = useMemo(() => {
        const m = new Map();
        rows.forEach((r) => {
            const k = r.client_num || `ca${r.ca_id}`;
            const c = m.get(k) || { key: k, client_num: r.client_num, client_name: r.client_name, first_name: r.first_name, businesses: [], accounts: [], mobiles: [], periods: [], balance: 0, last_sms: null };
            c.businesses.push(r.trade_name);
            c.accounts.push({ ca_id: r.ca_id, trade_name: r.trade_name, branch_code: r.branch_code, balance: r.balance, periods: r.periods });
            r.mobiles.forEach((n) => { if (!c.mobiles.includes(n)) c.mobiles.push(n); });
            c.periods.push(...r.periods);
            c.balance = Math.round((c.balance + r.balance) * 100) / 100;
            if (r.last_sms && (!c.last_sms || r.last_sms.date > c.last_sms.date)) c.last_sms = r.last_sms;
            m.set(k, c);
        });
        // same period in 2 businesses → one period (amounts added)
        const merge = (list) => Object.values(list.reduce((a, p) => { (a[p.period] ||= { period: p.period, balance: 0 }).balance += p.balance; return a; }, {}));
        return [...m.values()].map((c) => ({ ...c, periods: merge(c.periods), trade_name: [...new Set(c.businesses.filter(Boolean))].join(", ") }));
    }, [rows]);
    const q = query.trim().toLowerCase();
    const shownBills = useMemo(() => clients.filter((r) => !q || [r.client_name, r.client_num, ...(r.mobiles || [])].join(" ").toLowerCase().includes(q)), [clients, q]);
    const shownMsgs = useMemo(() => msgs.filter((r) => !q || [r.client_name, r.trade_name, r.recipient, r.message, r.sent_by].join(" ").toLowerCase().includes(q)), [msgs, q]);
    const pickedRows = clients.filter((r) => picked[r.key]);
    const allShownPicked = shownBills.length > 0 && shownBills.every((r) => picked[r.key] || !r.mobiles.length);
    const togglePickAll = () => setPicked((p) => {
        const n = { ...p };
        shownBills.forEach((r) => { if (r.mobiles.length) n[r.key] = !allShownPicked; });
        return n;
    });

    const billCols = [
        {
            // header: tick = select every client shown that has a mobile number
            key: "pick", sortable: false, csv: false,
            label: <input type="checkbox" className="bc-check" checked={allShownPicked} onChange={togglePickAll} disabled={!shownBills.length}
                aria-label="Select all shown" title="Select all shown" />,
            render: (r) => (
                <input type="checkbox" className="bc-check" disabled={!r.mobiles.length} checked={!!picked[r.key]}
                    onClick={(e) => e.stopPropagation()} onChange={(e) => setPicked((p) => ({ ...p, [r.key]: e.target.checked }))}
                    aria-label={`Select ${r.client_name}`} title={r.mobiles.length ? "Select" : "No mobile number"} />
            ),
        },
        { key: "client_name", label: "Client", render: (r) => <span><span className="strong">{r.client_name || "—"}</span><small className="bc-sub">{r.client_num}</small></span> },
        // { key: "trade_name", label: "Business", … }  hidden: one row per client
        {
            key: "mobiles", label: "Mobile", value: (r) => r.mobiles.join(", "), render: (r) => (r.mobiles.length
                ? <span className="mono">{r.mobiles[0]}{r.mobiles.length > 1 && <small className="bc-more" title={r.mobiles.join("\n")}> +{r.mobiles.length - 1}</small>}</span>
                : <span className="bc-none">No mobile</span>),
        },
        { key: "periods", label: "Open periods", value: (r) => r.periods.length, render: (r) => (r.periods.length ? <span title={r.periods.map((p) => `${p.period}: ${n2(p.balance)}`).join("\n")}>{r.periods.length} · {r.periods[0].period}{r.periods.length > 1 ? " …" : ""}</span> : <span className="muted">—</span>) },
        { key: "balance", label: "Bill Amount", align: "right", value: (r) => r.balance, render: (r) => <span className="mono strong">{n2(r.balance)}</span> },
        { key: "last", label: "Last SMS", value: (r) => r.last_sms?.date || "", render: (r) => (r.last_sms ? <span className="bc-last">{statusBadge(r.last_sms.status)}<small>{when(r.last_sms.date)}</small></span> : <span className="muted">Never</span>) },
        {
            key: "sms", label: "", sortable: false, csv: false, render: (r) => (
                <button type="button" className="btn btn-sm bc-sms" disabled={!r.mobiles.length || !ready} onClick={(e) => { e.stopPropagation(); setCompose([r]); }}
                    title={!ready ? "Brevo is not set up yet" : r.mobiles.length ? "Send SMS" : "No mobile number"}>
                    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /></svg>
                    SMS
                </button>
            ),
        },
    ];
    const msgCols = [
        { key: "date", label: "Date & Time", render: (r) => <span className="mono">{when(r.date)}</span> },
        { key: "client_name", label: "Client", render: (r) => <span className="strong">{r.client_name}</span> },
        // { key: "trade_name", label: "Business" },  hidden: per client
        { key: "recipient", label: "Mobile", render: (r) => <span className="mono">{r.recipient}</span> },
        { key: "amount", label: "Bill Amount", align: "right", value: (r) => r.amount, render: (r) => <span className="mono">{n2(r.amount)}</span> },
        { key: "message", label: "Message", render: (r) => <span className="bc-msg" title={r.message}>{r.message}</span> },
        { key: "status", label: "Status", value: (r) => SMS_STATUS[r.status]?.[0] || r.status, render: (r) => <span className="bc-last">{statusBadge(r.status)}{r.status_at && <small>{when(r.status_at)}</small>}</span> },
        { key: "sent_by", label: "Sent by", render: (r) => r.sent_by || "—" },
    ];

    const statusOpts = [{ value: "", label: "All statuses" }, { value: "failed", label: "Failed (any)" },
    ...Object.entries(SMS_STATUS).map(([value, [label]]) => ({ value, label }))];

    return (
        <>
            <SearchCard
                query={query}
                setQuery={setQuery}
                placeholder={tab === "billings" ? "Search client, business or mobile..." : "Search client, business, mobile or message..."}
                extra={(
                    <>
                        <div className="bc-tabs" role="tablist" aria-label="Show">
                            <button type="button" role="tab" aria-selected={tab === "billings"} className={tab === "billings" ? "is-on" : ""} onClick={() => setTab("billings")}>Billings</button>
                            <button type="button" role="tab" aria-selected={tab === "messages"} className={tab === "messages" ? "is-on" : ""} onClick={() => setTab("messages")}>Sent messages</button>
                        </div>
                        {tab === "billings" && (
                            <label className="bc-toggle"><input type="checkbox" checked={onlyOpen} onChange={(e) => setOnlyOpen(e.target.checked)} /> With balance only</label>
                        )}
                        {tab === "messages" && (
                            <div className="bc-sel"><SearchSelect value={msgStatus} onChange={setMsgStatus} options={statusOpts} aria-label="Status" /></div>
                        )}
                    </>
                )}
                actions={[
                    { label: syncing ? "Updating…" : "Update status", icon: "refresh", onClick: syncStatus, disabled: syncing || !ready },
                    { label: loading ? "Loading…" : "Refresh", icon: "refresh", onClick: load, disabled: loading },
                    ...(tab === "billings" ? [{ label: `Send SMS${pickedRows.length ? ` (${pickedRows.length})` : ""}`, icon: "plus", variant: "primary", disabled: !pickedRows.length || !ready, onClick: () => setCompose(pickedRows) }] : []),
                ]}
                sticky
            />

            {!ready && <div className="alert-error" role="alert">Brevo is not set up yet: add <span className="mono">BREVO_API_KEY</span> and <span className="mono">BREVO_SMS_SENDER</span> to the backend .env, then run php artisan optimize:clear.</div>}
            {error && <div className="alert-error" role="alert">{error} <button className="btn btn-sm" onClick={load}>Try again</button></div>}

            <div className="sales-table">
                {tab === "billings" ? (
                    <DataTable bodyHeight={TABLE_HEIGHT} columns={billCols} rows={loading ? [] : shownBills} rowKey="key" exportName="broadcast-billings"
                        showToolbar={false} emptyText={loading ? "Loading…" : "No open billings."} />
                ) : (
                    <DataTable bodyHeight={TABLE_HEIGHT} columns={msgCols} rows={loading ? [] : shownMsgs} rowKey="id" exportName={`broadcast-sms-${from}-to-${to}`}
                        showToolbar={false} emptyText={loading ? "Loading…" : "No SMS sent in this period."} onRowClick={(r) => setView(r)} />
                )}
            </div>

            {compose && (
                <ComposeSms rows={compose} onClose={() => setCompose(null)}
                    onSent={() => { setCompose(null); setPicked({}); loadBillings(); }} />
            )}
            {view && <MessageView row={view} onClose={() => setView(null)} />}
        </>
    );
}

/* ---------- SMS popup: template · message · numbers · preview ---------- */
function ComposeSms({ rows, onClose, onSent }) {
    const notify = useToast();
    const [templates, setTemplates] = useState([]);
    const [tplId, setTplId] = useState("");
    const [body, setBody] = useState("");
    const [nums, setNums] = useState(() => Object.fromEntries(rows.map((r) => [r.key, r.mobiles.slice(0, 1)])));   // primary by default
    // businesses in the SMS: all with a balance, ticked by default
    const [bizOn, setBizOn] = useState(() => Object.fromEntries(rows.map((r) => [r.key, (r.accounts || []).filter((a) => a.balance > 0).map((a) => a.ca_id)])));
    const toggleBiz = (key, id) => setBizOn((m) => { const l = m[key] || []; return { ...m, [key]: l.includes(id) ? l.filter((x) => x !== id) : [...l, id] }; });
    // the client as the SMS will describe it (only the ticked businesses)
    const asSent = (r) => {
        const acc = (r.accounts || []).filter((a) => (bizOn[r.key] || []).includes(a.ca_id));
        const periods = Object.values(acc.flatMap((a) => a.periods).reduce((x, p) => { (x[p.period] ||= { period: p.period, balance: 0 }).balance += p.balance; return x; }, {}));
        return { ...r, trade_name: [...new Set(acc.map((a) => a.trade_name).filter(Boolean))].join(", "), balance: Math.round(acc.reduce((t, a) => t + a.balance, 0) * 100) / 100, periods };
    };
    const [sending, setSending] = useState(false);
    const [askSend, setAskSend] = useState(false);
    const [saveTpl, setSaveTpl] = useState(null);          // { name, is_default }
    const [err, setErr] = useState("");

    const loadTemplates = useCallback(() => apiFetch("/broadcast/templates").then((l) => {
        setTemplates(l || []);
        return l || [];
    }), []);
    useEffect(() => {
        loadTemplates().then((l) => { const d = l.find((t) => t.is_default) || l[0]; if (d) { setTplId(String(d.id)); setBody(d.body); } }).catch(() => { });
    }, [loadTemplates]);

    const pickTpl = (v) => { setTplId(v); const t = templates.find((x) => String(x.id) === String(v)); if (t) setBody(t.body); };
    const insert = (ph) => setBody((b) => `${b}${b && !b.endsWith(" ") ? " " : ""}${ph}`);
    const first = rows[0];
    const preview = render(body, asSent(first));
    const seg = segments(preview);
    const ok = (r) => (nums[r.key] || []).length && (bizOn[r.key] || []).length;
    const total = rows.reduce((a, r) => a + (ok(r) ? (nums[r.key] || []).length : 0), 0);
    const toggleNum = (ca, n) => setNums((m) => { const l = m[ca] || []; return { ...m, [ca]: l.includes(n) ? l.filter((x) => x !== n) : [...l, n] }; });

    const send = async () => {
        setAskSend(false); setErr("");
        if (!body.trim()) return setErr("Type the message first.");
        if (!total) return setErr("Pick at least one business and one mobile number.");
        const items = rows.filter(ok).map((r) => (r.client_num
            ? { client_num: r.client_num, ca_ids: bizOn[r.key], recipients: nums[r.key] }
            : { ca_id: Number(r.key.slice(2)), recipients: nums[r.key] }));
        setSending(true);
        try {
            const r = await apiFetch("/broadcast/send", { method: "POST", body: JSON.stringify({ template: body, items }) });
            notify(r.message || "SMS sent.", r.failed ? "error" : "success");
            if (r.errors?.length) setErr(r.errors.join("\n"));
            if (r.sent) onSent();
        } catch (e) { setErr(e.message || "Couldn't send the SMS."); }
        finally { setSending(false); }
    };

    const saveTemplate = async () => {
        try {
            const r = await apiFetch(saveTpl.id ? `/broadcast/templates/${saveTpl.id}` : "/broadcast/templates", {
                method: saveTpl.id ? "PUT" : "POST", body: JSON.stringify({ name: saveTpl.name, body, is_default: !!saveTpl.is_default }),
            });
            notify(r.message || "Template saved.");
            await loadTemplates();
            setTplId(String(r.id));
            setSaveTpl(null);
        } catch (e) { notify(e.message || "Couldn't save the template.", "error"); }
    };

    const tplOpts = [{ value: "", label: "— Type your own —" }, ...templates.map((t) => ({ value: String(t.id), label: t.is_default ? `${t.name} (default)` : t.name }))];
    const curTpl = templates.find((t) => String(t.id) === String(tplId));

    return (
        <Modal title={rows.length === 1 ? `Send SMS · ${first.client_name}` : `Send SMS · ${rows.length} clients`} onClose={() => !sending && onClose()} size="xlg"
            footer={(
                <div className="bc-foot">
                    <span className="muted">{total} SMS · {seg.n} part{seg.n === 1 ? "" : "s"} each</span>
                    <div>
                        <button className="btn" onClick={onClose} disabled={sending}>Cancel</button>
                        <button className="btn btn-primary" onClick={() => setAskSend(true)} disabled={sending || !total || !body.trim()}>{sending ? "Sending…" : `Send ${total} SMS`}</button>
                    </div>
                </div>
            )}>
            {err && <div className="alert-error bc-err" role="alert">{err}</div>}
            <div className="bc-compose">
                <div className="bc-left">
                    <div className="field">
                        <span className="field-label">Template</span>
                        <div className="bc-tplrow">
                            <div className="bc-grow"><SearchSelect value={tplId} onChange={pickTpl} options={tplOpts} aria-label="Template" /></div>
                            <button type="button" className="btn btn-sm" onClick={() => setSaveTpl({ id: null, name: "", is_default: false })} disabled={!body.trim()}>Save as new</button>
                            {curTpl && <button type="button" className="btn btn-sm" onClick={() => setSaveTpl({ id: curTpl.id, name: curTpl.name, is_default: !!curTpl.is_default })}>Update</button>}
                        </div>
                    </div>
                    <div className="field">
                        <span className="field-label">Message</span>
                        <textarea className="input bc-text" rows={6} maxLength={1000} value={body} onChange={(e) => setBody(e.target.value)} />
                        <div className="bc-chips">
                            {PLACEHOLDERS.map(([ph, l]) => <button key={ph} type="button" className="bc-chip" onClick={() => insert(ph)} title={`Insert ${l}`}>{l}</button>)}
                        </div>
                    </div>
                    <div className="bc-preview">
                        <span className="bc-ph-label">Preview · {first.client_name}</span>
                        <div className="bc-bubble">{preview || <i className="muted">Empty message</i>}</div>
                        <small className="muted">{preview.length} characters · {seg.n} SMS part{seg.n === 1 ? "" : "s"}{seg.uni ? " (special characters: 70 per part)" : ""}</small>
                    </div>
                </div>

                <div className="bc-right">
                    <span className="field-label">Send to ({total})</span>
                    <ul className="bc-recips">
                        {rows.map((r) => (
                            <li key={r.key}>
                                <div className="bc-rhead"><b>{r.client_name}</b><span className="mono strong">{n2(asSent(r).balance)}</span></div>
                                <small className="muted">{r.client_num}</small>
                                <span className="bc-sublabel">Businesses</span>
                                <ul className="bc-biz">
                                    {(r.accounts || []).map((a) => {
                                        const on = (bizOn[r.key] || []).includes(a.ca_id);
                                        return (
                                            <li key={a.ca_id}>
                                                <label className={`bc-bizrow${on ? " is-on" : ""}`}>
                                                    <input type="checkbox" checked={on} onChange={() => toggleBiz(r.key, a.ca_id)} />
                                                    <span className="bc-bizname" title={a.periods.map((p) => `${p.period}: ${n2(p.balance)}`).join("\n")}>
                                                        {a.trade_name}<small>{a.periods.map((p) => p.period).join(", ") || "No open period"}</small>
                                                    </span>
                                                    <span className="mono">{n2(a.balance)}</span>
                                                </label>
                                            </li>
                                        );
                                    })}
                                </ul>
                                <span className="bc-sublabel">Mobile</span>
                                <div className="bc-nums">
                                    {r.mobiles.map((n) => (
                                        <label key={n} className={`bc-num${(nums[r.key] || []).includes(n) ? " is-on" : ""}`}>
                                            <input type="checkbox" checked={(nums[r.key] || []).includes(n)} onChange={() => toggleNum(r.key, n)} />
                                            <span className="mono">{n}</span>
                                        </label>
                                    ))}
                                </div>
                            </li>
                        ))}
                    </ul>
                </div>
            </div>

            {askSend && (
                <ConfirmDialog title={`Send ${total} SMS?`} message="Each SMS is charged by Brevo. This can't be undone." confirmLabel="Send"
                    onCancel={() => setAskSend(false)} onConfirm={send} />
            )}
            {saveTpl && (
                <Modal title={saveTpl.id ? "Update template" : "Save as new template"} onClose={() => setSaveTpl(null)}
                    footer={<><button className="btn" onClick={() => setSaveTpl(null)}>Cancel</button><button className="btn btn-primary" onClick={saveTemplate} disabled={!saveTpl.name.trim()}>Save</button></>}>
                    <label className="field"><span className="field-label">Template name</span>
                        <input className="input" value={saveTpl.name} maxLength={100} onChange={(e) => setSaveTpl({ ...saveTpl, name: e.target.value })} autoFocus /></label>
                    <label className="bc-toggle" style={{ marginTop: 10 }}><input type="checkbox" checked={saveTpl.is_default} onChange={(e) => setSaveTpl({ ...saveTpl, is_default: e.target.checked })} /> Use as the default template</label>
                </Modal>
            )}
        </Modal>
    );
}

/* ---------- one sent SMS: message + every status Brevo reported ---------- */
function MessageView({ row, onClose }) {
    return (
        <Modal title={`SMS · ${row.client_name}`} onClose={onClose} size="lg" footer={<button className="btn" onClick={onClose}>Close</button>}>
            <dl className="bc-dl">
                <div><dt>Client</dt><dd>{row.client_name}</dd></div>
                {row.trade_name && <div><dt>Businesses</dt><dd>{row.trade_name}</dd></div>}
                <div><dt>Mobile</dt><dd className="mono">{row.recipient}</dd></div>
                <div><dt>Bill Amount</dt><dd className="mono">{n2(row.amount)}</dd></div>
                <div><dt>Status</dt><dd>{statusBadge(row.status)}</dd></div>
                <div><dt>Sent</dt><dd>{when(row.date)}{row.sent_by ? ` · ${row.sent_by}` : ""}</dd></div>
                {row.periods && <div><dt>Periods</dt><dd>{row.periods}</dd></div>}
            </dl>
            <div className="bc-bubble bc-bubble-lg">{row.message}</div>
            {row.error && <div className="alert-error" role="alert" style={{ marginTop: 10 }}>{row.error}</div>}
            <h4 className="bc-h">Status history</h4>
            <ol className="bc-timeline">
                <li><span className="bc-dot is-blue" /><b>Sent to Brevo</b><small>{when(row.date)}</small></li>
                {(row.events || []).map((e, i) => {
                    const [l, t] = SMS_STATUS[e.event] || [e.event, "gray"];
                    return <li key={i}><span className={`bc-dot is-${t}`} /><b>{l}</b><small>{e.date ? when(String(e.date).replace("T", " ").slice(0, 16)) : ""}{e.reason ? ` · ${e.reason}` : ""}</small></li>;
                })}
                {!(row.events || []).length && <li className="muted"><span className="bc-dot is-gray" />No delivery report yet. Click “Update status” on the page.</li>}
            </ol>
        </Modal>
    );
}