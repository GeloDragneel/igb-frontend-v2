// HR → Payroll: cut-off runs (draft → computed → approved → released), every employee's pay, payslip
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Modal from "../../components/Modal";
import { useToast } from "../../components/Toast";
import { exportCsv } from "../../utils/exportRows";
import { Badge, DataTable, Field, PageHead, Stat, api, fmtDate, n2, todayPH, useForm } from "./HRShared";
import "./Payroll.css";
import "./PayrollPrint.css";
import SupervisorOverride from "./SupervisorOverride";
import ConfirmDialog from "../../components/ConfirmDialog";
import { apiBlob } from "../../context/AuthContext";
import { useEmployeeLookups } from "./Employeeform";

const nameOf = (e) => (e ? `${e.last_name}, ${e.first_name}` : "—");

/* SSS / PhilHealth / Pag-IBIG share a cut-off deducts */
export const SHARES = [["0", "Not deducted"], ["0.5", "Half of the month"], ["1", "Whole month"]];
export const BENEFITS = [["sss_share", "SSS"], ["philhealth_share", "PhilHealth"], ["pagibig_share", "Pag-IBIG"]];
export const shareText = (v) => (Number(v) >= 1 ? "whole" : Number(v) > 0 ? "half" : "none");
export const benefitsText = (r) => BENEFITS.map(([k, l]) => `${l} ${shareText(r[k] ?? (r.deduct_contributions ? 1 : 0))}`).join(" · ");
export const dayText = (d) => (Number(d) >= 31 ? "end of month" : `day ${d}`);

/** period of a cut-off for a month ("2026-10" = the month the period ENDS) — same rule as PayrollCutoff::period() */
export function cutoffPeriod(c, month) {
  if (!c || !/^\d{4}-\d{2}$/.test(month || "")) return null;
  const [y, m] = month.split("-").map(Number);
  const dim = (yy, mm) => new Date(Date.UTC(yy, mm, 0)).getUTCDate();
  const ymd = (yy, mm, dd) => `${yy}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
  let fy = y;
  let fm = m;
  if (Number(c.end_day) < Number(c.start_day)) { fm = m - 1; if (fm === 0) { fm = 12; fy = y - 1; } }
  const to = ymd(y, m, Math.min(Number(c.end_day), dim(y, m)));
  const pay = new Date(`${to}T00:00:00Z`);
  pay.setUTCDate(pay.getUTCDate() + Number(c.pay_days_after || 0));
  return { period_from: ymd(fy, fm, Math.min(Number(c.start_day), dim(fy, fm))), period_to: to, pay_date: pay.toISOString().slice(0, 10) };
}

export default function Payroll() {
  const notify = useToast();
  const [year, setYear] = useState(Number(todayPH().slice(0, 4)));
  const [runs, setRuns] = useState(null);
  const [runId, setRunId] = useState(null);
  const [creating, setCreating] = useState(false);
  const [cutoffs, setCutoffs] = useState([]);
  const loadCutoffs = useCallback(() => { api.get("/hr/payroll-cutoffs").then(setCutoffs).catch(() => setCutoffs([])); }, []);
  useEffect(() => { loadCutoffs(); }, [loadCutoffs]);

  const loadRuns = useCallback(() => {
    api.get(`/hr/payroll?year=${year}`).then((r) => {
      // latest first (newest period, then newest created) · cancelled ones at the bottom
      const list = [...r].sort((a, b) => (a.status === "cancelled") - (b.status === "cancelled")
        || String(b.period_from).localeCompare(String(a.period_from)) || b.id - a.id);
      setRuns(list);
      setRunId((cur) => (cur && list.some((x) => x.id === cur) ? cur : list[0]?.id || null));
    }).catch(() => setRuns([]));
  }, [year]);
  useEffect(() => { loadRuns(); }, [loadRuns]);

  // year · payroll · New payroll — shown at the top of the payroll card
  const picker = (
    <div className="pr-pick">
      <div className="pr-year">
        <button type="button" onClick={() => { setYear((y) => y - 1); setRunId(null); }} aria-label="Previous year">‹</button>
        <b>{year}</b>
        <button type="button" onClick={() => { setYear((y) => y + 1); setRunId(null); }} aria-label="Next year">›</button>
      </div>
      <select className="input pr-select" value={runId || ""} onChange={(e) => setRunId(Number(e.target.value))} aria-label="Payroll">
        {!runs?.length && <option value="">No payroll yet</option>}
        {(runs || []).map((r) => <option key={r.id} value={r.id}>{r.code} · {fmtDate(r.period_from)} – {fmtDate(r.period_to)} ({r.status})</option>)}
      </select>
      <button type="button" className="btn btn-primary btn-sm" onClick={() => setCreating(true)}>New payroll</button>
    </div>
  );

  return (
    <div className="hr">
      {runId
        ? <RunDetail id={runId} notify={notify} onChanged={loadRuns} picker={picker} />
        : (
          <section className="card hr-section pr-head">
            {picker}
            {runs && <p className="pr-none">No payroll in {year} yet. Click <b>New payroll</b> to create one for a cut-off.</p>}
          </section>
        )}

      {creating && (
        <CreateRun cutoffs={cutoffs} onClose={() => setCreating(false)}
          onDone={(r) => { notify(r.message); setCreating(false); setRunId(r.run.id); loadRuns(); }}
          onFail={(e) => notify(e.message || "Couldn't create.", "error")} />
      )}

    </div>
  );
}

/* supervisor actions: a supervisor does it directly, HR needs a supervisor override */
const SUPERVISOR_ACTIONS = {
  cancel: ["Cancel payroll", "The computed pay of every employee in this payroll is removed and the payroll is marked cancelled."],
  approve: ["Approve payroll", "Approving posts the loan deductions and locks the attendance."],
  "undo-approve": ["Undo approval", "The loan payments it posted are removed and the attendance is unlocked, so you can recompute."],
  "undo-release": ["Undo release", "The payroll goes back to approved."],
};

function RunDetail({ id, notify, onChanged, picker }) {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState("");
  const [slip, setSlip] = useState(null);
  const [q, setQ] = useState("");
  const [override, setOverride] = useState(null); // supervisor action waiting for username + password
  // ticked employees → Print DTR · Print payslip · Email payslip
  const [picked, setPicked] = useState(() => new Set());
  const [pdf, setPdf] = useState(null);          // { url, name }
  const [printing, setPrinting] = useState("");
  const [askEmail, setAskEmail] = useState(null);   // "payslip" | "dtr"
  useEffect(() => { setPicked(new Set()); }, [id]);

  const load = useCallback(() => { setData(null); api.get(`/hr/payroll/${id}`).then(setData).catch(() => setData({ run: null, items: [] })); }, [id]);
  useEffect(() => { load(); }, [load]);

  const send = (what, method = "post", body = {}) => {
    setBusy(what);
    const url = `/hr/payroll/${id}/${what}`;
    return (method === "del" ? api.del(url) : api.post(url, body)).then((r) => { notify(r.message); setOverride(null); load(); onChanged(); })
      .catch((e) => notify(e.message || "Couldn't do that.", "error")).finally(() => setBusy(""));
  };
  const act = (what, method = "post") => {
    if (SUPERVISOR_ACTIONS[what]) { setOverride(what); return; } // always the supervisor login
    send(what, method);
  };
  const canEdit = true;
  const skips = (empId) => {
    const x = data?.exclusions?.[empId];
    if (!x) return "";
    const nLoans = (x.skip_loan_ids || []).length;
    return [x.skip_sss && "SSS", x.skip_philhealth && "PhilHealth", x.skip_pagibig && "Pag-IBIG", x.skip_loans && "loans", nLoans && `${nLoans} loan(s)`].filter(Boolean).join(", ");
  };

  const run = data?.run;
  // Company filter (the employee's company / branch) · only the companies that are in this payroll
  const [company, setCompany] = useState("");
  const lkCo = useEmployeeLookups();
  const companies = useMemo(() => {
    const inRun = new Set((data?.items || []).map((i) => String(i.employee?.company_caid ?? "")));
    const list = (lkCo?.companies || []).filter((c) => inRun.has(String(c.value)));
    return inRun.has("") ? [...list, { value: "none", label: "(no company)" }] : list;
  }, [data, lkCo]);
  const items = useMemo(() => {
    const term = q.trim().toLowerCase();
    return (data?.items || []).filter((i) => (!term || nameOf(i.employee).toLowerCase().includes(term))
      && (!company || (company === "none" ? !i.employee?.company_caid : String(i.employee?.company_caid) === company)));
  }, [data, q, company]);
  const sum = (k) => items.reduce((s, i) => s + (Number(i[k]) || 0), 0);
  const allOn = items.length > 0 && items.every((i) => picked.has(i.id));
  const togglePick = (itemId, on) => setPicked((p) => { const n = new Set(p); on ? n.add(itemId) : n.delete(itemId); return n; });
  const toggleAll = (on) => setPicked((p) => { const n = new Set(p); items.forEach((i) => (on ? n.add(i.id) : n.delete(i.id))); return n; });
  const pickedIds = [...picked];
  const printPdf = async (kind) => {
    setPrinting(kind);
    try {
      const blob = await apiBlob(`/print/${kind}?run=${id}&items=${pickedIds.join(",")}`);
      setPdf({ url: URL.createObjectURL(new Blob([blob], { type: "application/pdf" })), name: `${kind.toUpperCase()}-${data?.run?.code || id}.pdf` });
    } catch (e) { notify(e.message || "Couldn't make the PDF.", "error"); }
    finally { setPrinting(""); }
  };
  const closePdf = () => { if (pdf) URL.revokeObjectURL(pdf.url); setPdf(null); };
  const savePdf = () => { const a = document.createElement("a"); a.href = pdf.url; a.download = pdf.name; a.click(); };
  const emailSlips = () => {
    const kind = askEmail;
    setAskEmail(null);
    setPrinting(`email-${kind}`);
    api.post("/print/payslip/email", { run: id, items: pickedIds, kind })
      .then((r) => notify(r.message, r.failed?.length || r.skipped?.length ? "error" : undefined))
      .catch((e) => notify(e.message || "Couldn't send the payslips.", "error"))
      .finally(() => setPrinting(""));
  };

  const csv = () => exportCsv(`Payroll-${run.code}`, [
    { label: "Employee", value: (i) => nameOf(i.employee) }, { label: "Type", value: (i) => i.salary_type },
    { label: "Days worked", value: (i) => i.days_worked }, { label: "Absent", value: (i) => i.days_absent },
    ...[["basic_pay", "Basic"], ["ot_pay", "OT"], ["night_diff_pay", "Night diff"], ["holiday_pay", "Holiday"], ["leave_pay", "Leave"], ["allowance", "Allowance"],
    ["absent_deduction", "Absences"], ["late_undertime_deduction", "Late/UT"], ["gross_pay", "Gross"], ["sss_ee", "SSS"], ["philhealth_ee", "PhilHealth"],
    ["pagibig_ee", "Pag-IBIG"], ["withholding_tax", "Tax"], ["loan_deduction", "Loans"], ["net_pay", "Net pay"]]
      .map(([k, l]) => ({ label: l, money: true, value: (i) => i[k] })),
    { label: "Bank", value: (i) => i.bank_name }, { label: "Account", value: (i) => i.account_no },
  ], items);

  // the employee list fills the rest of the screen and scrolls by itself (the page does not)
  const listRef = useRef(null);
  useEffect(() => {
    const fit = () => {
      const el = listRef.current;
      if (!el) return;
      const top = el.getBoundingClientRect().top + window.scrollY;
      el.style.setProperty("--pr-list-h", `${Math.max(240, window.innerHeight - top - 24)}px`);
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [data]);

  if (!data) return <section className="card hr-section pr-head">{picker}<p className="pr-none">Loading…</p></section>;
  if (!run) return <section className="card hr-section pr-head">{picker}<p className="pr-none">Payroll not found.</p></section>;

  return (
    <>
      <section className="card hr-section pr-head">
        {picker}
        <header className="pr-run">
          <div className="pr-run-info">
            <h5>{run.code} <Badge status={run.status} /></h5>
            <span>
              {fmtDate(run.period_from)} – {fmtDate(run.period_to)} · pay date {fmtDate(run.pay_date)} · {run.frequency.replace("_", "-")}
              {" · "}{benefitsText(run)}{run.deduct_loans ? " · with loans" : " · no loans"}
            </span>
          </div>
          <div className="pr-run-act">
            {canEdit && ["draft", "computed"].includes(run.status) && <button type="button" className="btn btn-primary btn-sm" disabled={!!busy} onClick={() => act("compute")}>{busy === "compute" ? "Computing…" : run.status === "draft" ? "Compute" : "Recompute"}</button>}
            {canEdit && run.status === "computed" && <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => act("approve")}>Approve</button>}
            {canEdit && run.status === "approved" && <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => act("undo-approve")}>Undo approval</button>}
            {canEdit && run.status === "approved" && <button type="button" className="btn btn-primary btn-sm" disabled={!!busy} onClick={() => act("release")}>Release</button>}
            {canEdit && run.status === "released" && <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => act("undo-release")}>Undo release</button>}
            {canEdit && ["draft", "computed"].includes(run.status) && <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => act("cancel")}>Cancel</button>}
            <button type="button" className="btn btn-sm" onClick={csv} disabled={!items.length}>CSV</button>
          </div>
        </header>
      </section>

      <div className="hr-stats">
        <Stat label="Employees" value={items.length} />
        <Stat label="Gross pay" value={n2(sum("gross_pay"))} />
        <Stat label="Deductions" value={n2(sum("total_deductions"))} sub={`Tax ${n2(sum("withholding_tax"))} · Loans ${n2(sum("loan_deduction"))}`} tone="is-orange" />
        <Stat label="Net pay" value={n2(sum("net_pay"))} tone="is-green" />
        <Stat label="Employer share" value={n2(sum("sss_er") + sum("sss_ec") + sum("philhealth_er") + sum("pagibig_er"))} sub="SSS + EC · PhilHealth · Pag-IBIG" />
      </div>

      <section className="card hr-section pr-list-card">
        <header className="pr-list-head">
          <h5>Employees <em>{items.length}</em></h5>
          <div className="pr-print">
            <span className="hr-muted">{picked.size} ticked</span>
            <button type="button" className="btn btn-sm" disabled={!picked.size || !!printing} onClick={() => printPdf("dtr")}>{printing === "dtr" ? "Making…" : "Print DTR"}</button>
            <button type="button" className="btn btn-sm" disabled={!picked.size || !!printing} onClick={() => printPdf("payslip")}>{printing === "payslip" ? "Making…" : "Print payslip"}</button>
            <button type="button" className="btn btn-sm btn-primary" disabled={!picked.size || !!printing} onClick={() => setAskEmail("dtr")}>{printing === "email-dtr" ? "Sending…" : "Email DTR"}</button>
            <button type="button" className="btn btn-sm btn-primary" disabled={!picked.size || !!printing} onClick={() => setAskEmail("payslip")}>{printing === "email-payslip" ? "Sending…" : "Email payslip"}</button>
          </div>
          <select className="input pr-company" value={company} onChange={(e) => setCompany(e.target.value)} aria-label="Company">
            <option value="">All companies</option>
            {companies.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </select>
          <input className="input" type="search" placeholder="Search employee…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search employee" />
        </header>
        <div ref={listRef} className="pr-list">
          <DataTable rows={items} onRow={(i) => setSlip(i.id)} empty={run.status === "draft" ? "Click Compute to build this payroll." : "No employee."}
            totals={["basic_pay", "ot_pay", "night_diff_pay", "holiday_pay", "gross_pay", "sss_ee", "philhealth_ee", "pagibig_ee", "withholding_tax", "loan_deduction", "net_pay"]}
            cols={[
              {
                key: "pick", label: <input type="checkbox" checked={allOn} onChange={(e) => toggleAll(e.target.checked)} aria-label="Tick every employee" />, cls: "c",
                render: (i) => <input type="checkbox" checked={picked.has(i.id)} onClick={(e) => e.stopPropagation()} onChange={(e) => togglePick(i.id, e.target.checked)} aria-label={`Tick ${nameOf(i.employee)}`} />
              },
              { key: "employee", label: "Employee", render: (i) => <><b>{nameOf(i.employee)}</b><span className="hr-sub">{i.salary_type} · {n2(i.salary_type === "monthly" ? i.monthly_rate : i.daily_rate)}{skips(i.employee_id) ? ` · no ${skips(i.employee_id)}` : ""}</span></> },
              { key: "days_worked", label: "Days", cls: "n", render: (i) => <>{Number(i.days_worked)}{Number(i.days_absent) > 0 && <span className="hr-sub">{Number(i.days_absent)} absent</span>}</> },
              { key: "basic_pay", label: "Basic", cls: "n", money: true },
              { key: "ot_pay", label: "OT", cls: "n", money: true },
              { key: "night_diff_pay", label: "Night diff", cls: "n", money: true },
              { key: "holiday_pay", label: "Holiday", cls: "n", money: true },
              { key: "gross_pay", label: "Gross", cls: "n", render: (i) => <b>{n2(i.gross_pay)}</b> },
              { key: "sss_ee", label: "SSS", cls: "n", money: true },
              { key: "philhealth_ee", label: "PhilHealth", cls: "n", money: true },
              { key: "pagibig_ee", label: "Pag-IBIG", cls: "n", money: true },
              { key: "withholding_tax", label: "Tax", cls: "n", money: true },
              { key: "loan_deduction", label: "Loans", cls: "n", money: true },
              { key: "net_pay", label: "Net pay", cls: "n", render: (i) => <b>{n2(i.net_pay)}</b> },
            ]} />
        </div>
      </section>

      {slip && (
        <Payslip id={slip} run={run} exclusions={data.exclusions || {}} canEdit={canEdit && ["draft", "computed"].includes(run.status)} notify={notify}
          onSaved={() => { setSlip(null); load(); onChanged(); }} onClose={() => setSlip(null)} />
      )}
      {pdf && (
        <Modal title={pdf.name} onClose={closePdf} size="xxlg"
          footer={<><button className="btn" onClick={closePdf}>Close</button><button className="btn btn-primary" onClick={savePdf}>Download PDF</button></>}>
          <iframe src={pdf.url} title={pdf.name} className="pr-pdf" />
        </Modal>
      )}
      {askEmail && (
        <ConfirmDialog title={`Email the ${askEmail === "dtr" ? "DTR" : "payslip"} to ${picked.size} employee(s)?`}
          message={`Each ticked employee gets his own ${askEmail === "dtr" ? "DTR" : "payslip"} PDF at the email on his profile (Contact tab). Employees without an email are skipped.`}
          confirmLabel="Send" onCancel={() => setAskEmail(null)} onConfirm={emailSlips} />
      )}
      {override && (
        <SupervisorOverride title={`${SUPERVISOR_ACTIONS[override][0]} · ${run.code}`} message={SUPERVISOR_ACTIONS[override][1]} confirmLabel={SUPERVISOR_ACTIONS[override][0]}
          onSubmit={(cred) => send(override, "post", cred)} onClose={() => setOverride(null)} />
      )}
    </>
  );
}

/* benefit switches on the payslip: only the ones this cut-off deducts */
const SKIPS = [["skip_sss", "SSS", "sss_share"], ["skip_philhealth", "PhilHealth", "philhealth_share"], ["skip_pagibig", "Pag-IBIG", "pagibig_share"]];
const shareOfRun = (run, key) => Number(run?.[key] ?? (run?.deduct_contributions ? 1 : 0));
/* choose the SSS / PhilHealth bracket (or the Pag-IBIG amount) of ONE employee in this payroll · Automatic = the bracket of his gross */
function BracketPick({ kind, skip, saving, onClose, onSave }) {
  const isHdmf = kind === "HDMF";
  const type = kind === "SSS" ? "sss" : "phic";
  const field = kind === "SSS" ? "sss_bracket_id" : kind === "PHIC" ? "phic_bracket_id" : "pagibig_ee";
  const [rows, setRows] = useState(isHdmf ? [] : null);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(skip[field] ?? null);
  const [amt, setAmt] = useState(skip.pagibig_ee ?? "");
  useEffect(() => { if (!isHdmf) api.get(`/hr/brackets/${type}`).then((r) => setRows((r || []).filter((b) => b.is_active !== false && b.is_active !== 0))).catch(() => setRows([])); }, [isHdmf, type]);
  const shown = (rows || []).filter((b) => !q.trim() || [b.bracket_code, b.range_from, b.range_to, b.mo_sal_credit].some((v) => String(v ?? "").toLowerCase().includes(q.trim().toLowerCase())));
  const ee = (b) => (kind === "SSS" ? b.ee : b.ps);
  const er = (b) => (kind === "SSS" ? Number(b.er || 0) + Number(b.ec || 0) : b.es);
  const title = { SSS: "SSS bracket", PHIC: "PhilHealth bracket", HDMF: "Pag-IBIG amount" }[kind];
  return (
    <Modal title={`${title} · this employee in this payroll`} onClose={onClose} size={isHdmf ? undefined : "lg"}
      footer={<>
        <button className="btn" onClick={() => onSave({ [field]: null })} disabled={saving} title="Back to the bracket of his gross">Automatic</button>
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" disabled={saving || (isHdmf ? amt === "" || Number(amt) < 0 : !sel)}
          onClick={() => onSave({ [field]: isHdmf ? Number(amt) : Number(sel) })}>{saving ? "Saving…" : "Save & recompute"}</button>
      </>}>
      {isHdmf ? (
        <div className="hr-form">
          <Field label="Employee share (monthly)" hint="× the share this cut-off deducts (half / whole)">
            <input type="number" min="0" step="0.01" className="input" value={amt} onChange={(e) => setAmt(e.target.value)} autoFocus />
          </Field>
        </div>
      ) : (
        <>
          <input className="input" type="search" placeholder="Search bracket, salary…" value={q} onChange={(e) => setQ(e.target.value)} style={{ marginBottom: 10 }} />
          {rows === null ? <p className="hr-muted">Loading…</p> : (
            <div className="hr-bracket-pick">
              <table className="table">
                <thead><tr><th>Bracket</th><th className="n">Salary from</th><th className="n">to</th><th className="n">MSC</th><th className="n">Employee</th><th className="n">Employer</th></tr></thead>
                <tbody>
                  {shown.map((b) => (
                    <tr key={b.id} className={Number(sel) === Number(b.id) ? "is-on" : ""} onClick={() => setSel(b.id)}>
                      <td><label className="hr-check"><input type="radio" name="bracket" checked={Number(sel) === Number(b.id)} onChange={() => setSel(b.id)} /> <b>{b.bracket_code}</b></label></td>
                      <td className="n">{n2(b.range_from)}</td><td className="n">{b.range_to != null ? n2(b.range_to) : "and up"}</td>
                      <td className="n">{n2(b.mo_sal_credit)}</td><td className="n"><b>{n2(ee(b))}</b></td><td className="n">{n2(er(b))}</td>
                    </tr>
                  ))}
                  {shown.length === 0 && <tr><td colSpan={6} className="c hr-muted">No bracket.</td></tr>}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      <p className="hr-hint">Only this employee in this payroll. The amount is × the share this cut-off deducts (half / whole). Automatic = the bracket of his gross pay.</p>
    </Modal>
  );
}

/** "10 days × 575.08" · "2 h × 89.84" · "35 min" */
const qtyText = (l) => {
  const q = Number(l.quantity);
  const unit = ["BASIC", "LEAVE", "RH_UNWORKED", "ABSENT", "BDAY_DAY", "FIESTA_DAY"].includes(l.code) ? (q === 1 ? "day" : "days") : l.code === "LATE_UT" ? "min" : "h";
  return l.rate != null && Number(l.rate) > 0 && unit !== "min" ? `${q} ${unit} × ${n2(l.rate)}` : `${q} ${unit}`;
};

/** payslip lines of the same kind together: "Overtime Dec 11", "Overtime Dec 12" … → Overtime (total) · first word(s) before the date */
const GROUP_OF = [[/^overtime/i, "Overtime"], [/^premium/i, "Premium (rest day / holiday)"], [/^regular holiday/i, "Regular holiday"], [/^special holiday/i, "Special holiday"]];
function groupLines(list) {
  const out = [];
  const at = {};
  list.forEach((l) => {
    const g = GROUP_OF.find(([re]) => re.test(String(l.description || "")));
    const key = g ? g[1] : `#${l.id}`;
    if (at[key] === undefined) { at[key] = out.length; out.push({ key, label: g ? g[1] : l.description, items: [], total: 0, hours: 0 }); }
    const x = out[at[key]];
    x.items.push(l);
    x.total += Number(l.amount) || 0;
    if (g && g[1] !== "Regular holiday") x.hours += Number(l.quantity) || 0;
  });
  return out;
}

/* absences and late are taken out of the gross, so the payslip shows them under earnings */
const LESS_GROSS = ["ABSENT", "LATE_UT"];

function Payslip({ id, run, exclusions, canEdit, notify, onSaved, onClose }) {
  const [s, setS] = useState(null);
  const [skip, setSkip] = useState(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => { api.get(`/hr/payroll/items/${id}`).then(setS).catch(() => setS(false)); }, [id]);
  useEffect(() => {
    if (!s) return;
    const x = exclusions[s.employee_id] || {};
    setSkip({
      ...Object.fromEntries(SKIPS.map(([k]) => [k, !!x[k]])), skip_tax: !!Number(x.skip_tax || 0), skip_loan_ids: (x.skip_loan_ids || []).map(Number),
      skip_po_ids: ids(x.skip_po_ids), skip_insurance_ids: ids(x.skip_insurance_ids),
      // bracket chosen on the payslip (null = automatic by the gross)
      sss_bracket_id: x.sss_bracket_id ?? null, phic_bracket_id: x.phic_bracket_id ?? null, pagibig_ee: x.pagibig_ee ?? null,
    });
  }, [s, exclusions]);
  const benefits = SKIPS.filter(([, , share]) => shareOfRun(run, share) > 0);
  const loans = s?.loan_dues || [];
  // ids saved as a JSON text or an array
  function ids(v) { try { return (Array.isArray(v) ? v : JSON.parse(v || "[]") || []).map(Number); } catch { return []; } }
  const toggleId = (key, id, on) => setSkip((p) => ({ ...p, [key]: on ? p[key].filter((x) => x !== id) : [...p[key], id] }));
  const toggleLoan = (id, on) => setSkip((p) => ({ ...p, skip_loan_ids: on ? p.skip_loan_ids.filter((x) => x !== id) : [...p.skip_loan_ids, id] }));
  const [pickFor, setPickFor] = useState(null);   // "SSS" | "PHIC" | "HDMF" → choose its bracket / amount
  const saveSkip = (extra = {}) => {
    setSaving(true);
    return api.post(`/hr/payroll/${run.id}/exclusions`, { employee_id: s.employee_id, ...skip, ...extra, skip_loans: false })
      .then((r) => { notify(r.message); setPickFor(null); onSaved(); })
      .catch((e) => notify(e.message || "Couldn't save.", "error"))
      .finally(() => setSaving(false));
  };
  // const lines = (kind) => (s?.lines || []).filter((l) => (kind === "earning"
  //   ? l.kind === "earning" || (l.kind === "deduction" && LESS_GROSS.includes(l.code))
  //   : l.kind === kind && !LESS_GROSS.includes(l.code)));
  // absences and late / undertime are shown under DEDUCTIONS · gross before them, net pay stays the same
  const lines = (kind) => (s?.lines || []).filter((l) => l.kind === kind);
  const [openGroup, setOpenGroup] = useState(null);   // "earning:Overtime" → its breakdown is shown
  const lessGross = (s?.lines || []).filter((l) => l.kind === "deduction" && LESS_GROSS.includes(l.code)).reduce((t, l) => t + (Number(l.amount) || 0), 0);
  const grossShown = (Number(s?.gross_pay) || 0) + lessGross;
  const dedShown = (Number(s?.total_deductions) || 0) + lessGross;
  return (
    <Modal title={s ? `Payslip · ${nameOf(s.employee)}` : "Payslip"} onClose={onClose} size="lg"
      footer={<button className="btn btn-primary" onClick={onClose}>Close</button>}>
      {s === null && <p className="hr-muted">Loading…</p>}
      {s === false && <p className="alert-error">Couldn't load the payslip.</p>}
      {s && (
        <div className="hr-entry">
          {/* summary */}
          <div className="hr-tiles">
            <div className="hr-tile"><small>Period</small><b>{fmtDate(s.run.period_from).replace(/, \d{4}$/, "")} – {fmtDate(s.run.period_to)}</b><span>pay date {fmtDate(s.run.pay_date)}</span></div>
            <div className="hr-tile"><small>Rate</small><b>{s.salary_type === "monthly" ? `${n2(s.monthly_rate)} / month` : `${n2(s.daily_rate)} / day`}</b><span>{s.salary_type === "monthly" ? "monthly-paid" : "daily-paid"}</span></div>
            <div className="hr-tile"><small>Days worked</small><b>{Number(s.days_worked)}</b><span>{Number(s.days_absent)} absent · {Number(s.days_paid_leave)} paid leave</span></div>
            <div className="hr-tile"><small>Bank</small><b>{s.bank_name || "—"}</b><span>{s.account_no || "No account"}</span></div>
          </div>
          <div className="hr-prof-ids">
            <span><small>SSS</small>{s.employee?.sss_no || "—"}</span>
            <span><small>PhilHealth</small>{s.employee?.phic_no || "—"}</span>
            <span><small>Pag-IBIG</small>{s.employee?.hdmf_no || "—"}</span>
            <span><small>TIN</small>{s.employee?.tin || "—"}</span>
          </div>

          {/* earnings · deductions */}
          <div className="hr-slip">
            {[["earning", "Earnings", grossShown, "Gross pay"], ["deduction", "Deductions", dedShown, "Total deductions"]].map(([kind, title, total, totalLabel]) => (
              <section key={kind} className="hr-slip-box">
                <h6>{title}</h6>
                {lines(kind).length === 0 && <p className="hr-blank">None</p>}
                <ul className="hr-slip-lines">
                  {/* {lines(kind).map((l) => (
                    <li key={l.id}>
                      <span>{l.description}{l.quantity != null && (kind === "earning" || LESS_GROSS.includes(l.code)) ? <small className="hr-sub">{qtyText(l)}</small> : null}</span>
                      <b>{n2(l.amount)}</b>
                    </li>
                  ))} */}
                  {/* same kind of line (Overtime, Premium, Regular holiday …) → ONE line with the total · click it for the breakdown */}
                  {groupLines(lines(kind)).map((g) => (g.items.length === 1 ? (
                    <li key={g.items[0].id}>
                      {/* SSS / PhilHealth / Pag-IBIG: click → choose the bracket for this employee in this payroll */}
                      {canEdit && skip && ["SSS", "PHIC", "HDMF"].includes(g.items[0].code) ? (
                        <button type="button" className="hr-slip-pick" onClick={() => setPickFor(g.items[0].code)} title="Change the bracket">
                          {g.items[0].description}
                          {(g.items[0].code === "SSS" && skip.sss_bracket_id) || (g.items[0].code === "PHIC" && skip.phic_bracket_id) || (g.items[0].code === "HDMF" && skip.pagibig_ee != null)
                            ? <small className="hr-sub">chosen · click to change</small> : <small className="hr-sub">click to change the bracket</small>}
                        </button>
                      ) : <span>{g.items[0].description}{g.items[0].quantity != null && (kind === "earning" || LESS_GROSS.includes(g.items[0].code)) ? <small className="hr-sub">{qtyText(g.items[0])}</small> : null}</span>}
                      <b>{n2(g.items[0].amount)}</b>
                    </li>
                  ) : (
                    <li key={g.key} className="hr-slip-group">
                      <button type="button" className="hr-slip-group-btn" onClick={() => setOpenGroup((o) => (o === `${kind}:${g.key}` ? null : `${kind}:${g.key}`))}
                        aria-expanded={openGroup === `${kind}:${g.key}`}>
                        <span>{g.label}<small className="hr-sub">{g.items.length} day(s){g.hours ? ` · ${n2(g.hours)} h` : ""} · {openGroup === `${kind}:${g.key}` ? "hide" : "show"} breakdown</small></span>
                        <b>{n2(g.total)}</b>
                      </button>
                      {openGroup === `${kind}:${g.key}` && (
                        <ul className="hr-slip-break">
                          {g.items.map((l) => (
                            <li key={l.id}><span>{l.description}{l.quantity != null ? <small className="hr-sub">{qtyText(l)}</small> : null}</span><b>{n2(l.amount)}</b></li>
                          ))}
                        </ul>
                      )}
                    </li>
                  )))}
                </ul>
                <div className="hr-slip-total"><span>{totalLabel}</span><b>{n2(total)}</b></div>
              </section>
            ))}
          </div>

          {/* paid by the company: employer share + employee share the company covers (not taken from the pay) */}
          {lines("employer").length > 0 && (
            <section className="hr-slip-box">
              <h6>Paid by the company · not deducted from the pay</h6>
              <ul className="hr-slip-lines">
                {lines("employer").map((l) => <li key={l.id}><span>{l.description}</span><b>{n2(l.amount)}</b></li>)}
              </ul>
              <div className="hr-slip-total"><span>Total paid by the company</span><b>{n2(lines("employer").reduce((t, l) => t + (Number(l.amount) || 0), 0))}</b></div>
            </section>
          )}

          {/* deduct switches (before approval) */}
          {canEdit && skip && (
            <fieldset className="hr-entry-times hr-slip-skip">
              <legend>Deduct in this payroll · this employee only</legend>
              <div className="hr-slip-checks">
                {benefits.map(([k, l, share]) => (
                  <label key={k} className="hr-check">
                    <input type="checkbox" checked={!skip[k]} onChange={(e) => setSkip((p) => ({ ...p, [k]: !e.target.checked }))} />
                    {l}{shareOfRun(run, share) < 1 ? " (half)" : ""} · {n2(s.benefit_amounts?.[share])}
                  </label>
                ))}
                {/* withholding tax: always here (ticking it back must not make it disappear) */}
                <label className="hr-check">
                  <input type="checkbox" checked={!skip.skip_tax} onChange={(e) => setSkip((p) => ({ ...p, skip_tax: !e.target.checked }))} />
                  Withholding tax{Number(s.withholding_tax) > 0 ? ` · ${n2(s.withholding_tax)}` : skip.skip_tax ? " · not deducted" : " · deducted after Save & recompute"}
                </label>
                {loans.map((d) => (
                  <label key={d.loan_id} className="hr-check">
                    <input type="checkbox" checked={!skip.skip_loan_ids.includes(Number(d.loan_id))} onChange={(e) => toggleLoan(Number(d.loan_id), e.target.checked)} />
                    Loan {d.reference_no} · {n2(d.amount)}
                  </label>
                ))}
                {(s.po_dues || []).map((d) => (
                  <label key={`po${d.id}`} className="hr-check">
                    <input type="checkbox" checked={!skip.skip_po_ids.includes(d.id)} onChange={(e) => toggleId("skip_po_ids", d.id, e.target.checked)} />
                    {d.label} · {d.type === "allowance" ? "+" : ""}{n2(d.amount)}{skip.skip_po_ids.includes(d.id) ? " · next payroll" : ""}
                  </label>
                ))}
                {(s.insurance_dues || []).map((d) => (
                  <label key={`ins${d.id}`} className="hr-check">
                    <input type="checkbox" checked={!skip.skip_insurance_ids.includes(d.id)} onChange={(e) => toggleId("skip_insurance_ids", d.id, e.target.checked)} />
                    {d.label} · {n2(d.ee)}
                  </label>
                ))}
              </div>
              <button type="button" className="btn btn-sm btn-primary" onClick={() => saveSkip()} disabled={saving}>{saving ? "Saving…" : "Save & recompute"}</button>
              <span className="hr-hint">Untick to not deduct it in {run.code}. Everyone else keeps the cut-off setting.</span>
            </fieldset>
          )}

          {pickFor && skip && (
            <BracketPick kind={pickFor} skip={skip} saving={saving} onClose={() => setPickFor(null)} onSave={(extra) => saveSkip(extra)} />
          )}

          {/* net pay */}
          <div className="hr-slip-net">
            <span>{n2(grossShown)} gross − {n2(dedShown)} deductions</span>
            <div><small>Net pay</small><b>{n2(s.net_pay)}</b></div>
          </div>
        </div>
      )}
    </Modal>
  );
}

function CreateRun({ cutoffs, onClose, onDone, onFail }) {
  const active = cutoffs.filter((c) => c.is_active);
  const today = todayPH();
  const thisMonth = today.slice(0, 7);
  const nextMonth = (() => { const d = new Date(`${thisMonth}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + 1); return d.toISOString().slice(0, 7); })();
  // the cut-off whose period has today (this month or next), else the first one
  const guess = (() => {
    for (const month of [thisMonth, nextMonth]) {
      const c = active.find((x) => { const p = cutoffPeriod(x, month); return p && p.period_from <= today && today <= p.period_to; });
      if (c) return { c, month };
    }
    return { c: active[0], month: thisMonth };
  })();
  const fromCutoff = (c, month) => {
    const p = cutoffPeriod(c, month) || {};
    return {
      cutoff_id: c ? String(c.id) : "", month, frequency: c?.frequency || "semi_monthly",
      period_from: p.period_from || today, period_to: p.period_to || today, pay_date: p.pay_date || today,
      sss_share: String(c?.sss_share ?? 0), philhealth_share: String(c?.philhealth_share ?? 0), pagibig_share: String(c?.pagibig_share ?? 0),
      deduct_loans: c ? !!c.deduct_loans : true,
    };
  };
  const [f, set, setF] = useForm({ ...fromCutoff(guess.c, guess.month), code: "", remarks: "" });
  const cut = active.find((x) => String(x.id) === f.cutoff_id);
  const autoCode = `PR-${(f.period_to || today).slice(0, 7)}-${cut ? cut.code : "…"}`;
  const pick = (id, month) => {
    const c = active.find((x) => String(x.id) === id);
    setF((p) => ({ ...p, ...(c ? fromCutoff(c, month) : { cutoff_id: "", month }) }));
  };
  const body = {
    ...f, code: f.code.trim() || null, cutoff_id: f.cutoff_id ? Number(f.cutoff_id) : null, month: f.cutoff_id ? f.month : null,
    sss_share: Number(f.sss_share), philhealth_share: Number(f.philhealth_share), pagibig_share: Number(f.pagibig_share),
  };
  return (
    <Modal title="New payroll" onClose={onClose} size="lg"
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={!f.period_from || !f.period_to || f.period_to < f.period_from} onClick={() => api.post("/hr/payroll", body).then(onDone).catch(onFail)}>Create</button></>}>
      {!active.length && <p className="hr-note is-warn">No cut-off yet. Add one in HR Settings → Payroll cut-offs, or use custom dates.</p>}
      <div className="hr-entry">
        <div className="hr-entry-row is-3">
          <Field label="Cut-off">
            <select className="input" value={f.cutoff_id} onChange={(e) => pick(e.target.value, f.month)}>
              {active.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
              <option value="">Custom dates</option>
            </select>
          </Field>
          {f.cutoff_id
            ? <Field label="Month" hint="The month the period ends"><input type="month" className="input" value={f.month} onChange={(e) => pick(f.cutoff_id, e.target.value)} /></Field>
            : (
              <Field label="Frequency">
                <select className="input" value={f.frequency} onChange={set("frequency")}>
                  <option value="semi_monthly">Semi-monthly</option><option value="monthly">Monthly</option><option value="weekly">Weekly</option>
                </select>
              </Field>
            )}
          <Field label="Payroll code" hint="Blank = automatic">
            <input className="input" value={f.code} maxLength={30} placeholder={autoCode}
              onChange={(e) => set("code", e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ""))} />
          </Field>
        </div>

        <fieldset className="hr-entry-times is-3">
          <legend>Period</legend>
          <Field label="From"><input type="date" className="input" value={f.period_from} onChange={set("period_from")} /></Field>
          <Field label="To"><input type="date" className="input" value={f.period_to} onChange={set("period_to")} /></Field>
          <Field label="Pay date"><input type="date" className="input" value={f.pay_date} onChange={set("pay_date")} /></Field>
        </fieldset>

        <fieldset className="hr-entry-times">
          <legend>Deductions in this payroll</legend>
          {BENEFITS.map(([k, l]) => (
            <Field key={k} label={l}>
              <select className="input" value={f[k]} onChange={set(k)}>{SHARES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
            </Field>
          ))}
          <Field label="Loan dues">
            <select className="input" value={f.deduct_loans ? "1" : "0"} onChange={(e) => set("deduct_loans", e.target.value === "1")}>
              <option value="1">Deduct</option><option value="0">Not deducted</option>
            </select>
          </Field>
        </fieldset>

        <Field label="Remarks"><input className="input" value={f.remarks} onChange={set("remarks")} placeholder="Optional" /></Field>
      </div>
      <p className="hr-note"><b>{f.code || autoCode}</b> · {fmtDate(f.period_from)} – {fmtDate(f.period_to)} · pay date {fmtDate(f.pay_date)}. Deductions come from the cut-off setting; changes here apply to this payroll only.</p>
    </Modal>
  );
}

/* HR Settings → Payroll cut-offs: the days of each cut-off and which benefits it deducts */
export function PayrollCutoffs({ notify }) {
  const [rows, setRows] = useState(null);
  const [edit, setEdit] = useState(null); // row, or {} for new
  const load = useCallback(() => { api.get("/hr/payroll-cutoffs").then(setRows).catch((e) => { notify(e.message || "Couldn't load the cut-offs.", "error"); setRows([]); }); }, [notify]);
  useEffect(() => { load(); }, [load]);
  const month = todayPH().slice(0, 7);
  return (
    <section className="card hr-section">
      <header className="hr-section-head">
        <div><h5>Payroll cut-offs</h5><span className="hr-muted">e.g. 11 – 25 and 26 – 10 · choose which cut-off deducts SSS, PhilHealth, Pag-IBIG and loans</span></div>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => setEdit({})}>New cut-off</button>
      </header>
      <DataTable loading={!rows} rows={rows || []} onRow={setEdit} empty="No cut-off yet." cols={[
        { key: "code", label: "Code", render: (c) => <><b>{c.code}</b>{!c.is_active && <span className="hr-sub">inactive</span>}</> },
        { key: "name", label: "Cut-off", render: (c) => <><b>{c.name}</b><span className="hr-sub">{dayText(c.start_day)} → {dayText(c.end_day)}{Number(c.end_day) < Number(c.start_day) ? " (next month)" : ""}</span></> },
        { key: "example", label: `Example (${month})`, render: (c) => { const p = cutoffPeriod(c, month); return p ? <>{fmtDate(p.period_from)} – {fmtDate(p.period_to)}<span className="hr-sub">pay {fmtDate(p.pay_date)}</span></> : "—"; } },
        ...BENEFITS.map(([k, l]) => ({ key: k, label: l, render: (c) => shareText(c[k]) })),
        { key: "deduct_loans", label: "Loans", render: (c) => (c.deduct_loans ? "yes" : "no") },
        { key: "act", label: "", cls: "n", render: (c) => <button type="button" className="btn btn-sm" onClick={(e) => { e.stopPropagation(); setEdit(c); }}>Edit</button> },
      ]} />
      <FiestaDays notify={notify} />
      {edit && <CutoffModal row={edit.id ? edit : null} count={(rows || []).length} month={month} onClose={() => setEdit(null)}
        onDone={(m) => { notify(m); setEdit(null); load(); }} onFail={(e) => notify(e.message || "Couldn't save.", "error")} />}
    </section>
  );
}

/* HR Settings → Fiesta days (local): worked on a work day of the shift = double pay (FIESTA rate) · rest day = not counted
   · birthday needs nothing here: it is the employee's Birthdate (BDAY rate) · not worked = file Birthday / Fiesta Leave */
function FiestaDays({ notify }) {
  const [year, setYear] = useState(Number(todayPH().slice(0, 4)));
  const [rows, setRows] = useState(null);
  const [edit, setEdit] = useState(null);
  const lk = useEmployeeLookups();
  const load = useCallback(() => { api.get(`/hr/fiestas?year=${year}`).then(setRows).catch((e) => { notify(e.message || "Couldn't load the fiestas.", "error"); setRows([]); }); }, [year, notify]);
  useEffect(() => { load(); }, [load]);
  const save = () => {
    const body = { fiesta_date: edit.fiesta_date, name: edit.name, company_caid: edit.company_caid ? Number(edit.company_caid) : null, is_active: true };
    (edit.id ? api.put(`/hr/fiestas/${edit.id}`, body) : api.post("/hr/fiestas", body))
      .then((r) => { notify(r.message); setEdit(null); load(); }).catch((e) => notify(e.message || "Couldn't save.", "error"));
  };
  const remove = (f) => api.del(`/hr/fiestas/${f.id}`).then((r) => { notify(r.message); load(); }).catch((e) => notify(e.message || "Couldn't remove.", "error"));
  return (
    <div className="pr-fiesta">
      <header className="hr-section-head">
        <div><h5>Fiesta days · {year}</h5><span className="hr-muted">Fiesta Work / Birthday Work filed + approved and worked on a work day = double pay · rest day not counted</span></div>
        <div className="hr-actions">
          <div className="pr-year">
            <button type="button" onClick={() => setYear((y) => y - 1)} aria-label="Previous year">‹</button><b>{year}</b>
            <button type="button" onClick={() => setYear((y) => y + 1)} aria-label="Next year">›</button>
          </div>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setEdit({ fiesta_date: `${year}-01-01`, name: "", company_caid: "" })}>New fiesta</button>
        </div>
      </header>
      <DataTable loading={!rows} rows={rows || []} empty={`No fiesta in ${year}.`} onRow={(f) => setEdit({ ...f, company_caid: f.company_caid ? String(f.company_caid) : "" })} cols={[
        { key: "fiesta_date", label: "Date", render: (f) => fmtDate(f.fiesta_date) },
        { key: "name", label: "Fiesta", render: (f) => <b>{f.name}</b> },
        { key: "company", label: "Company / branch", render: (f) => f.company || "All" },
        { key: "act", label: "", cls: "n", render: (f) => <button type="button" className="btn btn-sm" onClick={(e) => { e.stopPropagation(); remove(f); }}>Remove</button> },
      ]} />
      {edit && (
        <Modal title={edit.id ? `Fiesta · ${edit.name}` : "New fiesta"} onClose={() => setEdit(null)}
          footer={<><button className="btn" onClick={() => setEdit(null)}>Cancel</button><button className="btn btn-primary" disabled={!edit.fiesta_date || !edit.name.trim()} onClick={save}>Save</button></>}>
          <div className="hr-form">
            <Field label="Date"><input type="date" className="input" value={edit.fiesta_date?.slice(0, 10) || ""} onChange={(e) => setEdit({ ...edit, fiesta_date: e.target.value })} /></Field>
            <Field label="Fiesta"><input className="input" value={edit.name} maxLength={150} placeholder="e.g. Gingoog City Fiesta" onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
            <Field label="Company / branch" wide hint="Blank = every company / branch">
              <select className="input" value={edit.company_caid} onChange={(e) => setEdit({ ...edit, company_caid: e.target.value })}>
                <option value="">All</option>
                {(lk?.companies || []).map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
              </select>
            </Field>
          </div>
        </Modal>
      )}
    </div>
  );
}

function CutoffModal({ row, count, month, onClose, onDone, onFail }) {
  const [f, set] = useForm({
    code: row?.code || "", name: row?.name || "", frequency: row?.frequency || "semi_monthly",
    start_day: row?.start_day ?? 11, end_day: row?.end_day ?? 25, pay_days_after: row?.pay_days_after ?? 5,
    sss_share: String(Number(row?.sss_share ?? 0)), philhealth_share: String(Number(row?.philhealth_share ?? 0)), pagibig_share: String(Number(row?.pagibig_share ?? 0)),
    deduct_loans: row ? !!row.deduct_loans : true, is_active: row ? !!row.is_active : true, sort_order: row?.sort_order ?? count + 1,
  });
  const sample = cutoffPeriod(f, month);
  const save = () => {
    const body = {
      ...f, start_day: Number(f.start_day), end_day: Number(f.end_day), pay_days_after: Number(f.pay_days_after), sort_order: Number(f.sort_order) || 0,
      sss_share: Number(f.sss_share), philhealth_share: Number(f.philhealth_share), pagibig_share: Number(f.pagibig_share)
    };
    (row ? api.put(`/hr/payroll-cutoffs/${row.id}`, body) : api.post("/hr/payroll-cutoffs", body)).then((r) => onDone(r.message)).catch(onFail);
  };
  return (
    <Modal title={row ? `Cut-off ${row.code} · ${row.name}` : "New cut-off"} onClose={onClose} size="lg"
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" onClick={save} disabled={!f.code || !f.start_day || !f.end_day}>Save</button></>}>
      <div className="hr-form">
        <Field label="Code" hint={`End of the payroll code: PR-${month}-${f.code || "A"}`}>
          <input className="input" value={f.code} maxLength={20} placeholder="e.g. A or 1ST-CUT"
            onChange={(e) => set("code", e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ""))} />
        </Field>
        <Field label="Name" hint="Blank = from the days"><input className="input" value={f.name} onChange={set("name")} placeholder="e.g. 11 – 25" /></Field>
        <Field label="Start day"><input type="number" min="1" max="31" className="input" value={f.start_day} onChange={set("start_day")} /></Field>
        <Field label="End day" hint="31 = end of the month · lower than start day = next month (26 – 10)"><input type="number" min="1" max="31" className="input" value={f.end_day} onChange={set("end_day")} /></Field>
        <Field label="Pay date" hint="Days after the period ends"><input type="number" min="0" max="31" className="input" value={f.pay_days_after} onChange={set("pay_days_after")} /></Field>
        <Field label="Frequency">
          <select className="input" value={f.frequency} onChange={set("frequency")}><option value="semi_monthly">Semi-monthly</option><option value="monthly">Monthly</option></select>
        </Field>
        {BENEFITS.map(([k, l]) => (
          <Field key={k} label={l}>
            <select className="input" value={f[k]} onChange={set(k)}>{SHARES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
          </Field>
        ))}
        <Field label="Order"><input type="number" min="0" className="input" value={f.sort_order} onChange={set("sort_order")} /></Field>
        <label className="hr-check"><input type="checkbox" checked={f.deduct_loans} onChange={set("deduct_loans")} /> Deduct loan dues</label>
        <label className="hr-check"><input type="checkbox" checked={f.is_active} onChange={set("is_active")} /> Active</label>
      </div>
      {sample && <p className="hr-note">For {month}: {fmtDate(sample.period_from)} – {fmtDate(sample.period_to)} · pay date {fmtDate(sample.pay_date)} · {benefitsText(f)}</p>}
    </Modal>
  );
}