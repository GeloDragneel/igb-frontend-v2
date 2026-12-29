// HR → PO and Insurance: both go into the payroll
//   PO        employee · date · type (Allowance = added to the pay · Utang = deducted) · amount · remarks → the payroll whose period has the date
//   Insurance employee · description · total amount (÷ term = a month) · term (months) · start · dividend (Half = company pays half) · cut-off that deducts it
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import Modal from "../../components/Modal";
import { useToast } from "../../components/Toast";
import { Badge, DataTable, EmployeeSelect, Field, PageHead, Tabs, api, fmtDate, n2, todayPH } from "./HRShared";
import "./POInsurance.css";

const who = (r) => (r.last_name ? `${r.last_name}, ${r.first_name}` : "—");
const firstOfYear = () => `${todayPH().slice(0, 4)}-01-01`;

export function ManagePO() { return <POInsurance only="po" />; }
export function ManageInsurance() { return <POInsurance only="insurance" />; }

export default function POInsurance({ only = null }) {
  const notify = useToast();
  const [tab, setTab] = useState(only || "po");
  return (
    <div className="hr">
      <PageHead title={only === "po" ? "PO" : only === "insurance" ? "Insurance" : "PO & Insurance"}
        sub={tab === "po" ? "Allowance is added to the pay · Utang is deducted · in the payroll whose cut-off has the date"
          : "Deducted every month of the term at its cut-off · Half = the company pays half"} />
      {!only && <Tabs value={tab} onChange={setTab} tabs={[["po", "PO"], ["insurance", "Insurance"]]} />}
      {tab === "po" ? <POList notify={notify} /> : <InsuranceList notify={notify} />}
    </div>
  );
}

/* ============================== PO ============================== */
function POList({ notify }) {
  const [from, setFrom] = useState(firstOfYear());
  const [to, setTo] = useState(todayPH());
  const [empId, setEmpId] = useState("");
  const [type, setType] = useState("");
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState("");
  const [edit, setEdit] = useState(null);
  const [del, setDel] = useState(null);
  const load = useCallback(() => {
    setRows(null); setErr("");
    const q = new URLSearchParams({ ...(from && { from }), ...(to && { to }), ...(empId && { employee_id: empId }), ...(type && { type }) });
    api.get(`/hr/po?${q}`).then(setRows).catch((e) => { setErr(e.message || "Couldn't load."); setRows([]); });
  }, [from, to, empId, type]);
  useEffect(() => { load(); }, [load]);
  const sum = (t) => (rows || []).filter((r) => r.type === t).reduce((s, r) => s + Number(r.amount || 0), 0);
  const remove = () => api.del(`/hr/po/${del.id}`).then((r) => { notify(r.message); setDel(null); load(); }).catch((e) => notify(e.message || "Couldn't delete.", "error"));

  return (
    <section className="card hr-section">
      <header className="hr-section-head">
        <div className="hr-actions">
          <Field label="From"><input type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="To"><input type="date" className="input" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></Field>
          <Field label="Type">
            <select className="input" value={type} onChange={(e) => setType(e.target.value)}>
              <option value="">All</option><option value="allowance">Allowance</option><option value="utang">Utang</option>
            </select>
          </Field>
          <div className="hr-field hr-emp-pick"><span className="field-label">Employee</span><EmployeeSelect value={empId} onChange={setEmpId} allowAll /></div>
        </div>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => setEdit({ employee_id: empId, po_date: todayPH(), type: "utang", amount: "", remarks: "" })}>New PO</button>
      </header>
      {err && <div className="alert-error" role="alert">{err}</div>}
      <DataTable loading={!rows} rows={rows || []} empty="No PO in this period." onRow={(r) => !r.locked && setEdit({ ...r, employee_id: String(r.employee_id) })} cols={[
        { key: "po_date", label: "Date", render: (r) => fmtDate(r.po_date) },
        { key: "employee", label: "Employee", render: (r) => <b>{who(r)}</b> },
        { key: "type", label: "Type", render: (r) => <span className={`poi-type is-${r.type}`}>{r.type === "allowance" ? "Allowance" : "Utang"}</span> },
        { key: "remarks", label: "Remarks", cls: "wrap", render: (r) => r.remarks || "—" },
        { key: "amount", label: "Amount", cls: "n", render: (r) => <b>{n2(r.amount)}</b> },
        { key: "payroll", label: "Payroll", render: (r) => (r.payroll ? <>{r.payroll}{r.locked && <span className="hr-sub">approved · locked</span>}</> : <span className="hr-muted">not made yet</span>) },
        {
          key: "act", label: "", cls: "n", render: (r) => (!r.locked && (
            <span className="hr-row-actions">
              <button type="button" className="btn btn-sm" onClick={(e) => { e.stopPropagation(); setEdit({ ...r, employee_id: String(r.employee_id) }); }}>Edit</button>
              <button type="button" className="btn btn-sm" onClick={(e) => { e.stopPropagation(); setDel(r); }}>Delete</button>
            </span>))
        },
      ]} />
      {rows?.length > 0 && (
        <div className="hr-pad hr-kv">
          <div><span>Allowance (added)</span><b>{n2(sum("allowance"))}</b></div>
          <div><span>Utang (deducted)</span><b>{n2(sum("utang"))}</b></div>
          <div><span>PO</span><b>{rows.length}</b></div>
        </div>
      )}
      {edit && <POForm row={edit} onClose={() => setEdit(null)} onDone={(m) => { notify(m); setEdit(null); load(); }} onFail={(e) => notify(e.message || "Couldn't save.", "error")} />}
      {del && (
        <Modal title="Delete PO" onClose={() => setDel(null)}
          footer={<><button className="btn" onClick={() => setDel(null)}>Cancel</button><button className="btn btn-primary" onClick={remove}>Delete</button></>}>
          <p>Delete the {del.type === "allowance" ? "allowance" : "utang"} of <b>{n2(del.amount)}</b> for <b>{who(del)}</b> on {fmtDate(del.po_date)}?</p>
        </Modal>
      )}
    </section>
  );
}

function POForm({ row, onClose, onDone, onFail }) {
  const [f, setF] = useState({ employee_id: row.employee_id || "", po_date: String(row.po_date || todayPH()).slice(0, 10), type: row.type || "utang", amount: row.amount ?? "", remarks: row.remarks || "" });
  const [saving, setSaving] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e?.target ? e.target.value : e });
  const ok = f.employee_id && f.po_date && Number(f.amount) > 0;
  const save = () => {
    setSaving(true);
    const body = { employee_id: Number(f.employee_id), po_date: f.po_date, type: f.type, amount: Number(f.amount), remarks: f.remarks || null };
    (row.id ? api.put(`/hr/po/${row.id}`, body) : api.post("/hr/po", body)).then((r) => onDone(r.message)).catch(onFail).finally(() => setSaving(false));
  };
  return (
    <Modal title={row.id ? "Edit PO" : "New PO"} onClose={onClose} size="lg"
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={!ok || saving} onClick={save}>{saving ? "Saving…" : "Save"}</button></>}>
      <div className="poi-form">
        <div className="poi-sec">
          <h6>Type</h6>
          <div className="poi-seg is-big" role="radiogroup">
            {[["allowance", "Allowance", "Added to the pay"], ["utang", "Utang", "Deducted from the pay"]].map(([v, l, h]) => (
              <button key={v} type="button" role="radio" aria-checked={f.type === v} className={`${f.type === v ? "is-on" : ""} is-${v}`} onClick={() => setF({ ...f, type: v })}>
                <b>{l}</b><small>{h}</small>
              </button>
            ))}
          </div>
        </div>
        <div className="poi-sec">
          <h6>Details</h6>
          <div className="poi-grid2">
            <div className="hr-field"><span className="field-label">Employee</span><EmployeeSelect value={f.employee_id} onChange={set("employee_id")} /></div>
            <Field label="Date" hint="Goes into the payroll whose cut-off has this date"><input type="date" className="input" value={f.po_date} onChange={set("po_date")} /></Field>
            <Field label="Amount">
              <div className="poi-money"><span>₱</span><input type="number" min="0.01" step="0.01" className="input" value={f.amount} onChange={set("amount")} placeholder="0.00" /></div>
            </Field>
            <Field label="Remarks"><input className="input" maxLength={255} value={f.remarks} onChange={set("remarks")} placeholder="e.g. Cash advance, rice, gas" /></Field>
          </div>
        </div>
        <div className={`poi-sum is-one is-${f.type}`}>
          <div><small>{f.type === "allowance" ? "Added to the pay" : "Deducted from the pay"}</small><b>{f.type === "allowance" ? "+" : "−"} {n2(Number(f.amount) || 0)}</b>
            <span>{f.po_date ? `in the payroll of ${fmtDate(f.po_date)}` : ""}</span></div>
        </div>
      </div>
    </Modal>
  );
}

/* ============================== INSURANCE ============================== */
function InsuranceList({ notify }) {
  const [empId, setEmpId] = useState("");
  const [active, setActive] = useState("1");
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState("");
  const [edit, setEdit] = useState(null);
  const [del, setDel] = useState(null);
  const [cutoffs, setCutoffs] = useState([]);
  useEffect(() => { api.get("/hr/payroll-cutoffs").then((l) => setCutoffs(l.filter((c) => c.is_active))).catch(() => { }); }, []);
  const load = useCallback(() => {
    setRows(null); setErr("");
    const q = new URLSearchParams({ ...(empId && { employee_id: empId }), ...(active !== "" && { active }) });
    api.get(`/hr/insurance?${q}`).then(setRows).catch((e) => { setErr(e.message || "Couldn't load."); setRows([]); });
  }, [empId, active]);
  useEffect(() => { load(); }, [load]);
  const totals = useMemo(() => (rows || []).reduce((t, r) => ({ amount: t.amount + Number(r.amount), ee: t.ee + Number(r.employee_share), co: t.co + Number(r.company_share) }), { amount: 0, ee: 0, co: 0 }), [rows]);
  const remove = () => api.del(`/hr/insurance/${del.id}`).then((r) => { notify(r.message); setDel(null); load(); }).catch((e) => notify(e.message || "Couldn't delete.", "error"));

  return (
    <section className="card hr-section">
      <header className="hr-section-head">
        <div className="hr-actions">
          <Field label="Show">
            <select className="input" value={active} onChange={(e) => setActive(e.target.value)}>
              <option value="1">Active</option><option value="0">Stopped</option><option value="">All</option>
            </select>
          </Field>
          <div className="hr-field hr-emp-pick"><span className="field-label">Employee</span><EmployeeSelect value={empId} onChange={setEmpId} allowAll /></div>
        </div>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => setEdit({ employee_id: empId, description: "", amount: "", term_months: 12, start_date: `${todayPH().slice(0, 7)}-01`, dividend: "none", cutoff_id: "", is_active: true })}>New insurance</button>
      </header>
      {err && <div className="alert-error" role="alert">{err}</div>}
      <DataTable loading={!rows} rows={rows || []} empty="No insurance." onRow={(r) => setEdit({ ...r, employee_id: String(r.employee_id), cutoff_id: r.cutoff_id ? String(r.cutoff_id) : "" })} cols={[
        { key: "employee", label: "Employee", render: (r) => <b>{who(r)}</b> },
        { key: "description", label: "Description", cls: "wrap" },
        { key: "amount", label: "Total amount", cls: "n", render: (r) => <>{n2(r.amount)}<span className="hr-sub">{n2(r.monthly)} a month</span></> },
        { key: "term", label: "Term", render: (r) => <>{r.term_months} mo<span className="hr-sub">{String(r.start_date).slice(0, 7)} → {r.end_month} · {r.months_done}/{r.term_months} done</span></> },
        { key: "dividend", label: "Dividend", render: (r) => (r.dividend === "half" ? "Half (company pays half)" : "None") },
        { key: "employee_share", label: "Employee / month", cls: "n", money: true },
        { key: "company_share", label: "Company / month", cls: "n", money: true },
        { key: "cutoff", label: "Deducted at", render: (r) => (r.cutoff_code ? `${r.cutoff_code} · ${r.cutoff_name}` : "Every cut-off (split)") },
        { key: "is_active", label: "Status", render: (r) => <Badge status={r.is_active ? (r.months_done >= r.term_months ? "done" : "active") : "stopped"} /> },
        { key: "act", label: "", cls: "n", render: (r) => <button type="button" className="btn btn-sm" onClick={(e) => { e.stopPropagation(); setDel(r); }}>Delete</button> },
      ]} />
      {rows?.length > 0 && (
        <div className="hr-pad hr-kv">
          <div><span>Total amount</span><b>{n2(totals.amount)}</b></div>
          <div><span>Employees pay / month</span><b>{n2(totals.ee)}</b></div>
          <div><span>Company pays / month</span><b>{n2(totals.co)}</b></div>
        </div>
      )}
      {edit && <InsuranceForm row={edit} cutoffs={cutoffs} onClose={() => setEdit(null)} onDone={(m) => { notify(m); setEdit(null); load(); }} onFail={(e) => notify(e.message || "Couldn't save.", "error")} />}
      {del && (
        <Modal title="Delete insurance" onClose={() => setDel(null)}
          footer={<><button className="btn" onClick={() => setDel(null)}>Cancel</button><button className="btn btn-primary" onClick={remove}>Delete</button></>}>
          <p>Delete <b>{del.description}</b> of <b>{who(del)}</b>? Payrolls already approved keep what they deducted. To only stop it, open it and untick Active.</p>
        </Modal>
      )}
    </section>
  );
}

function InsuranceForm({ row, cutoffs, onClose, onDone, onFail }) {
  const [f, setF] = useState({
    employee_id: row.employee_id || "", description: row.description || "", amount: row.amount ?? "", term_months: row.term_months ?? 12,
    start_date: String(row.start_date || todayPH()).slice(0, 10), dividend: row.dividend || "none", cutoff_id: row.cutoff_id || "", is_active: row.is_active !== false && row.is_active !== 0,
  });
  const [saving, setSaving] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e?.target ? e.target.value : e });
  const amt = Number(f.amount) || 0;
  const term = Number(f.term_months) || 0;
  // amount = whole-term total → a month = amount ÷ term · half → the company pays half of the month
  const r2 = (v) => Math.round(v * 100) / 100;
  const eeAll = f.dividend === "half" ? r2(amt / 2) : amt;
  const coAll = r2(amt - eeAll);
  const ee = term >= 1 ? r2(eeAll / term) : 0;
  const co = term >= 1 ? r2(coAll / term) : 0;
  const monthly = r2(ee + co);
  const endMonth = (() => {
    if (!f.start_date || term < 1) return "—";
    const d = new Date(`${f.start_date.slice(0, 7)}-01T00:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() + term - 1);
    return d.toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
  })();
  const startMonth = f.start_date ? new Date(`${f.start_date.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" }) : "—";
  const cut = cutoffs.find((c) => String(c.id) === String(f.cutoff_id));
  const ok = f.employee_id && f.description.trim() && amt > 0 && term >= 1 && f.start_date;
  const save = () => {
    setSaving(true);
    const body = {
      employee_id: Number(f.employee_id), description: f.description.trim(), amount: amt, term_months: term,
      start_date: f.start_date, dividend: f.dividend, cutoff_id: f.cutoff_id ? Number(f.cutoff_id) : null, is_active: !!f.is_active
    };
    (row.id ? api.put(`/hr/insurance/${row.id}`, body) : api.post("/hr/insurance", body)).then((r) => onDone(r.message)).catch(onFail).finally(() => setSaving(false));
  };
  return (
    <Modal title={row.id ? `Insurance · ${row.description}` : "New insurance"} onClose={onClose} size="lg"
      footer={<>
        <label className="poi-switch" title="Untick to stop deducting">
          <input type="checkbox" checked={f.is_active} onChange={(e) => setF({ ...f, is_active: e.target.checked })} />
          <span className="poi-switch-ui" aria-hidden="true" />
          <span>{f.is_active ? "Active · deducted in payroll" : "Stopped · not deducted"}</span>
        </label>
        <span className="poi-spacer" />
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" disabled={!ok || saving} onClick={save}>{saving ? "Saving…" : "Save"}</button>
      </>}>
      <div className="poi-form">
        <div className="poi-sec">
          <h6>Who and what</h6>
          <div className="poi-grid2">
            <div className="hr-field"><span className="field-label">Employee</span><EmployeeSelect value={f.employee_id} onChange={set("employee_id")} /></div>
            <Field label="Description"><input className="input" maxLength={150} value={f.description} onChange={set("description")} placeholder="e.g. Sun Life · life insurance" /></Field>
          </div>
        </div>

        <div className="poi-sec">
          <h6>Amount and term</h6>
          <div className="poi-grid3">
            <Field label="Total amount" hint={term >= 1 && amt > 0 ? `${n2(monthly)} a month (÷ ${term})` : "Whole term, divided by the months"}>
              <div className="poi-money"><span>₱</span><input type="number" min="0.01" step="0.01" className="input" value={f.amount} onChange={set("amount")} placeholder="0.00" /></div>
            </Field>
            <Field label="Term">
              <div className="poi-unit"><input type="number" min="1" max="600" className="input" value={f.term_months} onChange={set("term_months")} /><span>months</span></div>
            </Field>
            <Field label="First month deducted"><input type="date" className="input" value={f.start_date} onChange={set("start_date")} /></Field>
          </div>
        </div>

        <div className="poi-sec">
          <h6>Who pays and when</h6>
          <div className="poi-grid2">
            <Field label="Dividend">
              <div className="poi-seg" role="radiogroup">
                {[["none", "None", "Employee pays all"], ["half", "Half", "Company pays half"]].map(([v, l, h]) => (
                  <button key={v} type="button" role="radio" aria-checked={f.dividend === v} className={f.dividend === v ? "is-on" : ""} onClick={() => setF({ ...f, dividend: v })}>
                    <b>{l}</b><small>{h}</small>
                  </button>
                ))}
              </div>
            </Field>
            <Field label="Deducted at" hint={f.cutoff_id ? "The whole month's amount at this cut-off" : "The month's amount is split between the cut-offs"}>
              <select className="input" value={f.cutoff_id} onChange={set("cutoff_id")}>
                <option value="">Every cut-off (split)</option>
                {cutoffs.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
              </select>
            </Field>
          </div>
        </div>

        <div className="poi-sum">
          <div><small>Employee pays</small><b>{n2(ee)}</b><span>a month · {n2(eeAll)} in all</span></div>
          <div><small>Company pays</small><b className={co ? "is-co" : ""}>{n2(co)}</b><span>a month · {n2(coAll)} in all</span></div>
          <div><small>Whole term</small><b>{n2(amt)}</b><span>{n2(monthly)} × {term || 0} months</span></div>
          <div><small>Deducted</small><b className="is-text">{startMonth} → {endMonth}</b><span>{cut ? `${cut.code} cut-off` : "every cut-off"}</span></div>
        </div>

        {row.id && <InsSchedule id={row.id} onFail={onFail} />}
      </div>
    </Modal>
  );
}

/* ---------- Insurance → payment schedule (every month of the term) · Pay = paid outside the payroll ---------- */
const INS_STATUS = { paid: ["Paid", "green"], partial: ["Partial", "amber"], unpaid: ["Unpaid", "red"], upcoming: ["Upcoming", "gray"] };
const monthLabel = (ym) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });

function InsSchedule({ id, onFail }) {
  const notify = useToast();
  const [data, setData] = useState(null);
  const [pay, setPay] = useState(null);       // month row being paid
  const [del, setDel] = useState(null);       // manual payment to delete
  const [open, setOpen] = useState(null);     // month whose payments are shown
  const load = useCallback(() => { api.get(`/hr/insurance/${id}/schedule`).then(setData).catch((e) => { setData({ months: [], totals: {} }); onFail(e); }); }, [id]);
  useEffect(() => { load(); }, [load]);
  const remove = () => api.del(`/hr/insurance/payments/${del.id}`).then((r) => { notify(r.message); setDel(null); load(); }).catch((e) => notify(e.message || "Couldn't delete.", "error"));
  if (!data) return <div className="poi-sec"><h6>Payment schedule</h6><p className="hr-hint">Loading…</p></div>;
  const t = data.totals || {};
  return (
    <div className="poi-sec">
      <h6>Payment schedule · employee share</h6>
      <div className="poi-sched-wrap">
        <table className="poi-sched">
          <thead>
            <tr><th>#</th><th>Month</th><th className="num">Due</th><th className="num">Company</th><th className="num">Payroll</th><th className="num">Manual</th><th className="num">Balance</th><th>Status</th><th /></tr>
          </thead>
          <tbody>
            {data.months.map((m) => {
              const [lbl, tone] = INS_STATUS[m.status] || [m.status, "gray"];
              const has = m.payrolls.length + m.payments.length > 0;
              return (
                <Fragment key={m.month}>
                  <tr className={`is-${m.status}${has ? " is-click" : ""}`} onClick={() => has && setOpen(open === m.month ? null : m.month)}>
                    <td>{m.no}</td>
                    <td>{monthLabel(m.month)}{has && <span className="poi-caret">{open === m.month ? "▾" : "▸"}</span>}</td>
                    <td className="num">{n2(m.due)}</td>
                    <td className="num muted">{n2(m.company)}</td>
                    <td className="num">{m.payroll ? n2(m.payroll) : "—"}</td>
                    <td className="num">{m.manual ? n2(m.manual) : "—"}</td>
                    <td className="num"><b>{m.balance ? n2(m.balance) : "—"}</b></td>
                    <td><span className={`poi-st is-${tone}`}>{lbl}</span></td>
                    <td className="act">{m.balance > 0 && <button type="button" className="btn btn-sm" onClick={(e) => { e.stopPropagation(); setPay(m); }}>Pay</button>}</td>
                  </tr>
                  {open === m.month && (
                    <tr className="poi-sched-detail">
                      <td />
                      <td colSpan={8}>
                        {m.payrolls.map((r, i) => (
                          <div key={`r${i}`} className="poi-pay"><span className="poi-src is-payroll">Payroll</span><span>{r.code}{r.pay_date ? ` · paid ${fmtDate(r.pay_date)}` : ""}</span><b>{n2(r.amount)}</b><span /></div>
                        ))}
                        {m.payments.map((p) => (
                          <div key={p.id} className="poi-pay"><span className="poi-src is-manual">Manual</span>
                            <span>{fmtDate(p.paid_date)}{p.or_number ? ` · OR ${p.or_number}` : ""}{p.remarks ? ` · ${p.remarks}` : ""}</span><b>{n2(p.amount)}</b>
                            <button type="button" className="btn btn-sm btn-link poi-del" onClick={() => setDel(p)}>Delete</button></div>
                        ))}
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
          <tfoot>
            <tr><td /><td>Total</td><td className="num">{n2(t.due)}</td><td className="num muted">{n2(t.company)}</td><td className="num">{n2(t.payroll)}</td><td className="num">{n2(t.manual)}</td><td className="num"><b>{n2(t.balance)}</b></td><td colSpan={2} /></tr>
          </tfoot>
        </table>
      </div>
      <span className="hr-hint">Payroll = deducted in an approved payroll. Manual = paid here, outside the payroll. A month paid in full is not deducted by the payroll anymore.</span>

      {pay && <InsPay id={id} m={pay} onClose={() => setPay(null)} onDone={(msg) => { notify(msg); setPay(null); load(); }} />}
      {del && (
        <Modal title="Delete payment" onClose={() => setDel(null)}
          footer={<><button className="btn" onClick={() => setDel(null)}>Cancel</button><button className="btn btn-primary" onClick={remove}>Delete</button></>}>
          <p>Delete the payment of <b>{n2(del.amount)}</b> on {fmtDate(del.paid_date)}?</p>
        </Modal>
      )}
    </div>
  );
}

function InsPay({ id, m, onClose, onDone }) {
  const notify = useToast();
  const [f, setF] = useState({ amount: m.balance, paid_date: todayPH(), or_number: "", remarks: "" });
  const [saving, setSaving] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const amt = Number(f.amount) || 0;
  const ok = amt > 0 && amt <= m.balance + 0.005 && f.paid_date;
  const save = () => {
    setSaving(true);
    api.post(`/hr/insurance/${id}/payments`, { month: m.month, amount: amt, paid_date: f.paid_date, or_number: f.or_number || null, remarks: f.remarks || null })
      .then((r) => onDone(r.message)).catch((e) => notify(e.message || "Couldn't save.", "error")).finally(() => setSaving(false));
  };
  return (
    <Modal title={`Pay · ${monthLabel(m.month)}`} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={!ok || saving} onClick={save}>{saving ? "Saving…" : "Record payment"}</button></>}>
      <div className="poi-form">
        <div className="poi-sum is-one"><div><small>Balance of the month</small><b>{n2(m.balance)}</b><span>due {n2(m.due)}{m.payroll ? ` · payroll ${n2(m.payroll)}` : ""}{m.manual ? ` · manual ${n2(m.manual)}` : ""}</span></div></div>
        <div className="poi-grid2">
          <Field label="Amount" hint={amt > m.balance + 0.005 ? "More than the balance" : ""}>
            <div className="poi-money"><span>₱</span><input type="number" min="0.01" step="0.01" className="input" value={f.amount} onChange={set("amount")} /></div>
          </Field>
          <Field label="Date paid"><input type="date" className="input" value={f.paid_date} onChange={set("paid_date")} /></Field>
          <Field label="OR no."><input className="input" maxLength={50} value={f.or_number} onChange={set("or_number")} /></Field>
          <Field label="Remarks"><input className="input" maxLength={255} value={f.remarks} onChange={set("remarks")} placeholder="e.g. Paid cash at the office" /></Field>
        </div>
      </div>
    </Modal>
  );
}