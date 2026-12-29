// Lending: investments (invest / top up / cash out anytime), loans (apply → approve → release → pay), members, settings
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Modal from "../../components/Modal";
import { useToast } from "../../components/Toast";
import SearchSelect from "../../components/SearchSelect";
import { Badge, DataTable, EmployeeSelect, Field, Pager, Tabs, api, fmtDate, n2, pct, todayPH, useForm, usePaged } from "./HRShared";
import "./Lending.css";
import "./LendingInvest.css";
import "./LendingTotals.css";
import "./LendingDeduction.css";
import "./LendingDashDetail.css";
import "./LendingBorrowers.css";
import "./LendingReports.css";
import { apiBlob } from "../../context/AuthContext";

const RATE_LABEL = { per_day: "per day", per_month: "per month", fixed: "fixed", flat: "per due · flat" };
const rateText = (r) => (r.interest_type === "fixed" ? `${n2(r.fixed_interest)} fixed` : `${pct(r.interest_rate, 3)} ${RATE_LABEL[r.interest_type] || ""}`);
// how often the dues fall
const FREQ_LABEL = { semi_monthly: "every 15th / end", monthly: "monthly", weekly: "weekly" };
// Excel penalty: 5% a month on the overdue due = 0.05 / 30 a day
const EXCEL_PENALTY = 0.001667;
const termText = (r) => (r.interest_type === "flat"
  ? `${r.dues || r.term_months} dues · ${FREQ_LABEL[r.due_frequency] || r.due_frequency}`
  : `${r.term_months} mo · ${r.due_frequency === "semi_monthly" ? "every cut-off" : FREQ_LABEL[r.due_frequency] || "monthly"}`);

export default function Lending() {
  const notify = useToast();
  const [tab, setTab] = useState("investments");
  const [lk, setLk] = useState({ members: [], settings: [] });
  const [tick, setTick] = useState(0);
  const refresh = () => setTick((t) => t + 1);

  useEffect(() => {
    Promise.all([api.get("/lending/members"), api.get("/hr/lookups")])
      .then(([members, l]) => setLk({ members, settings: l.lending })).catch(() => { });
  }, [tick]);

  const ctx = { notify, lk, refresh, tick };
  const mainRef = useFitTable();
  return (
    <div className="hr">
      <div className="ln-page">
        <aside className="ln-page-side"><Dashboard {...ctx} /></aside>
        <div className="ln-page-main" ref={mainRef}>
          <div className="ln-tabbar">
            <Tabs value={tab} onChange={setTab} tabs={[["investments", "Investments"], ["loans", "Loans"], ["dues", "Over Due / Due Today"], ["cashout", "Cash-out"], ["collection", "Collection"], ["members", "Members"], ["reports", "Reports"], ["settings", "Settings"]]} />
            <button type="button" className="btn btn-sm ln-refresh" onClick={refresh} title="Reload the dashboard and the list">
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M21 12a9 9 0 1 1-2.64-6.36" /><path d="M21 3v6h-6" />
              </svg>
              Refresh
            </button>
          </div>
          {tab === "investments" && <Investments {...ctx} />}
          {tab === "loans" && <Loans {...ctx} />}
          {tab === "dues" && <Dues {...ctx} />}
          {tab === "cashout" && <CashoutSheet {...ctx} />}
          {tab === "members" && <Members {...ctx} />}
          {tab === "reports" && <LendingReports {...ctx} />}
          {tab === "collection" && <Collection {...ctx} />}
          {tab === "settings" && <Settings {...ctx} />}
        </div>
      </div>
    </div>
  );
}

/* Dashboard — same tiles as the IGBLending Excel dashboard */
function Dashboard({ tick }) {
  const [d, setD] = useState(null);
  const [err, setErr] = useState("");
  useEffect(() => { setD(null); setErr(""); api.get("/lending/dashboard").then(setD).catch((e) => { setErr(e?.message || ""); setD(false); }); }, [tick]);
  if (d === false) return <div className="ln-dash-empty">Couldn't load the dashboard.{err && <><br /><small>{err}</small></>}</div>;
  const [detail, setDetail] = useState(null);          // dashboard key whose breakdown is open
  const [back, setBack] = useState([]);                // popups opened before it (← Back)
  const v = (k) => (d ? n2(d[k]) : "…");
  // every amount is clickable → popup with what makes it up (same divs / styles as before, just clickable)
  const click = (key, label) => ({
    role: "button", tabIndex: 0, title: `Show what makes up ${label}`,
    onClick: () => { if (d) { setBack([]); setDetail(key); } },
    onKeyDown: (e) => { if (d && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); setBack([]); setDetail(key); } },
  });
  const Tile = ({ label, k, tone, subs = [] }) => (
    <div className={`ln-dash-tile ${tone || ""}`}>
      <div className="ln-dash-label">{label}</div>
      <div className="ln-dash-value ln-dash-link" {...click(k, label)}>{v(k)}</div>
      {subs.map(([l, sk]) => (
        <div className="ln-dash-sub ln-dash-link" key={sk} {...click(sk, l)}><span>{l}</span><b>{v(sk)}</b></div>
      ))}
    </div>
  );
  return (
    <div className="ln-dash">
      <div className="ln-dash-asof">As of {d ? fmtDate(d.as_of) : "…"}</div>
      <div className="ln-dash-tiles">
        <Tile label="Capital" k="capital" tone="is-blue" subs={[["Total Investment", "total_investment"]]} />
        <Tile label="Cash Balance" k="cash_balance" tone="is-teal" subs={[["Withdrawal", "withdrawal"]]} />
        <Tile label="Total Lent" k="total_lent" tone="is-orange" />
        <Tile label="Total Collected" k="total_collected" tone="is-green" subs={[["Principal", "collected_principal"]]} />
        <Tile label="Total Receivable" k="total_receivable" tone="is-red" subs={[["Outstanding Principal", "outstanding_principal"], ["Future Interest", "future_interest"]]} />
        <Tile label="Net Profit" k="net_profit" tone="is-purple" />
      </div>
      {detail && <DashDetail k={detail} onOpen={(k) => { setBack((b) => [...b, detail]); setDetail(k); }}
        onBack={back.length ? () => { setDetail(back[back.length - 1]); setBack((b) => b.slice(0, -1)); } : null}
        onClose={() => { setDetail(null); setBack([]); }} />}
    </div>
  );
}

/* popup of one dashboard amount: how it is computed + every investment / loan in it (all rows, total = the tile amount) */
function DashDetail({ k, onOpen, onBack, onClose }) {
  const notify = useToast();
  const [x, setX] = useState(null);
  // Print PDF / Excel: made on the server (GET /print/lending-dashboard/{key}), same rows as here (with the search)
  const [pdf, setPdf] = useState(null);          // { url, name }
  const [busy, setBusy] = useState("");
  const fileOf = (fmt) => `LENDING-${String(x?.title || k).replace(/[^A-Za-z0-9]+/g, "_")}-${x?.as_of || ""}.${fmt}`;
  const print = async (fmt) => {
    setBusy(fmt);
    try {
      const blob = await apiBlob(`/print/lending-dashboard/${k}?format=${fmt}${q.trim() ? `&q=${encodeURIComponent(q.trim())}` : ""}`);
      if (fmt === "pdf") {
        setPdf({ url: URL.createObjectURL(new Blob([blob], { type: "application/pdf" })), name: fileOf("pdf") });
      } else {
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a"); a.href = url; a.download = fileOf("xlsx"); a.click();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
      }
    } catch (e) { notify(e.message || "Couldn't make the file.", "error"); }
    finally { setBusy(""); }
  };
  const closePdf = () => { if (pdf) URL.revokeObjectURL(pdf.url); setPdf(null); };
  const savePdf = () => { const a = document.createElement("a"); a.href = pdf.url; a.download = pdf.name; a.click(); };
  const [err, setErr] = useState("");
  const [q, setQ] = useState("");
  useEffect(() => { setX(null); setErr(""); setQ(""); api.get(`/lending/dashboard/detail/${k}`).then(setX).catch((e) => setErr(e?.message || "Couldn't load.")); }, [k]);
  const rows = useMemo(() => {
    if (!x) return [];
    const s = q.trim().toLowerCase();
    return s ? x.rows.filter((r) => [r.reference_no, r.name].some((t) => String(t || "").toLowerCase().includes(s))) : x.rows;
  }, [x, q]);
  const num = (c) => c.type === "money" || c.type === "int";
  const cell = (c, r) => (c.type === "money" ? n2(r[c.key]) : c.type === "date" ? (r[c.key] ? fmtDate(r[c.key]) : "—") : c.type === "int" ? Number(r[c.key] || 0) : (r[c.key] ?? "—"));
  const sum = (key) => rows.reduce((t, r) => t + Number(r[key] || 0), 0);
  const result = x ? x.formula.reduce((t, f) => t + (f.op === "−" ? -1 : 1) * Number(f.amount), 0) : 0;
  return (
    <Modal title={x ? `${x.title} · as of ${fmtDate(x.as_of)}` : "Loading…"} size="xlg" onClose={onClose}
      footer={<>
        {onBack && <button className="btn ln-dd-back" onClick={onBack}>← Back</button>}
        <button className="btn" onClick={() => print("pdf")} disabled={!x || !!busy}>{busy === "pdf" ? "Making PDF…" : "Print / PDF"}</button>
        <button className="btn" onClick={() => print("xlsx")} disabled={!x || !!busy}>{busy === "xlsx" ? "Making Excel…" : "Excel"}</button>
        <button className="btn btn-primary" onClick={onClose}>Close</button>
      </>}>
      {err && <div className="ln-dash-empty">{err}</div>}
      {!x && !err && <div className="ln-dash-empty">Loading…</div>}
      {x && (
        <div className="ln-dd">
          {x.formula.length > 0 && (
            <div className="ln-dd-formula">
              {x.formula.map((f, i) => (
                <div key={i} className="ln-dd-line">
                  <span className="ln-dd-op">{i === 0 && f.op === "+" ? "" : f.op}</span>
                  {f.key ? <button type="button" className="ln-dd-key" onClick={() => onOpen(f.key)}>{f.label}</button> : <span>{f.label}</span>}
                  <b>{n2(f.amount)}</b>
                </div>
              ))}
              <div className="ln-dd-line is-total"><span className="ln-dd-op">=</span><span>{x.title}</span><b>{n2(result)}</b></div>
            </div>
          )}
          {/* receivable by the year the dues fall due */}
          {x.years?.length > 0 && (
            <div className="ln-dd-years">
              {x.years.map((y) => (
                <button type="button" key={y.year} className="ln-dd-year" onClick={() => onOpen(`receivable_${y.year}`)} title={`Open the ${y.year} receivable`}>
                  <h6>{y.year} receivable <small>{y.dues} due(s)</small></h6>
                  <div><span>Principal</span><b>{n2(y.principal)}</b></div>
                  <div><span>Interest</span><b>{n2(y.interest)}</b></div>
                  <div className="is-total"><span>Total {y.year} receivable</span><b>{n2(y.total)}</b></div>
                  <span className="ln-dd-year-go">View borrowers →</span>
                </button>
              ))}
            </div>
          )}
          {x.columns.length > 0 && (
            <>
              <div className="ln-dd-bar">
                <span className="hr-muted">{rows.length} of {x.rows.length} row(s){x.total !== null && <> · total <b>{n2(x.total)}</b></>}</span>
                <input className="input ln-search" type="search" placeholder="Search ref #, name…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search" />
              </div>
              <div className="ln-dd-table">
                <table className="table">
                  <thead><tr>{x.columns.map((c) => <th key={c.key} className={num(c) ? "n" : ""}>{c.label}</th>)}</tr></thead>
                  <tbody>
                    {rows.map((r, i) => (
                      <tr key={i}>{x.columns.map((c) => <td key={c.key} className={num(c) ? "n" : ""}>{c.key === x.total_key ? <b>{cell(c, r)}</b> : cell(c, r)}</td>)}</tr>
                    ))}
                    {rows.length === 0 && <tr><td colSpan={x.columns.length} className="c hr-muted">None</td></tr>}
                  </tbody>
                  <tfoot>
                    <tr>{x.columns.map((c, i) => <td key={c.key} className={num(c) ? "n" : ""}>
                      {i === 0 ? <b>Total{q && " (search)"}</b> : num(c) ? <b>{c.type === "int" ? sum(c.key) : n2(sum(c.key))}</b> : ""}</td>)}</tr>
                  </tfoot>
                </table>
              </div>
            </>
          )}
        </div>
      )}
      {pdf && (
        <Modal title={x ? `${x.title} · PDF` : "PDF"} onClose={closePdf} size="xxlg"
          footer={<><button className="btn" onClick={closePdf}>Close</button><button className="btn btn-primary" onClick={savePdf}>Download PDF</button></>}>
          <iframe src={pdf.url} title={pdf.name} style={{ width: "100%", height: "calc(100vh - 220px)", minHeight: 420, border: 0 }} />
        </Modal>
      )}
    </Modal>
  );
}

/* Over Due / Due Today — unpaid dues of released loans */
function Dues({ tick }) {
  const [show, setShow] = useState("overdue");
  const [q, setQ] = useState("");
  const pg = useServerPage("/lending/dues", { type: show, q }, tick);
  const d = pg.data;
  return (
    <section className="card hr-section">
      <SectionBar>
        <Chips label="Show" value={show} onChange={setShow}
          options={[["overdue", "Over Due", d?.overdue_count], ["due_today", "Due Today", d?.due_today_count]]} />
        <input className="input ln-search" type="search" placeholder="Search LN #, borrower, ID…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search dues" />
      </SectionBar>
      <DataTable loading={pg.loading} rows={pg.rows} totals={["amount"]} empty={q ? "No due matches the search." : "None"}
        cols={[
          { key: "name", label: "Borrower", render: (r) => <><b>{r.name}</b>{r.code && <span className="hr-sub">{r.code}</span>}</> },
          { key: "reference_no", label: "Loan #" },
          { key: "due_no", label: "Due #", cls: "c" },
          { key: "due_date", label: "Due date", render: (r) => fmtDate(r.due_date) },
          ...(show === "overdue" ? [{ key: "days_late", label: "Days late", cls: "n" }] : []),
          { key: "deduction_mode", label: "Pay by", render: (r) => (r.deduction_mode === "payroll" ? "Payroll" : "Manual") },
          { key: "amount", label: "Amount", cls: "n", money: true },
        ]} />
      <Pager {...pg.pager} label="due(s)" />
    </section>
  );
}

/** default order of the Investments / Loans tables: reference # newest first */
const DEFAULT_SORT = { key: "reference_no", dir: "desc" };

/** clickable column header: 1st click ↓ (high → low / Z → A), 2nd ↑, 3rd = back to Ref # ↓ · sorting is done by the server
    (Ref # itself just switches ↓ / ↑) */
function SortHead({ k, label, sort, setSort, right }) {
  const on = sort.key === k;
  const next = () => setSort(!on ? { key: k, dir: "desc" }
    : sort.dir === "desc" ? { key: k, dir: "asc" }
      : k === DEFAULT_SORT.key ? { key: k, dir: "desc" } : DEFAULT_SORT);
  return (
    <button type="button" className={`ln-sort${on ? " is-on" : ""}${right ? " is-right" : ""}`} onClick={next}
      aria-label={`Sort by ${label}`} title={`Sort by ${label}`}>
      {label}<i aria-hidden="true">{on ? (sort.dir === "desc" ? "▼" : "▲") : "↕"}</i>
    </button>
  );
}

/* Cash-out: every active investor · capital + interest by the capital-share formula (like the Excel sheet) */
function CashoutSheet({ notify, tick, refresh }) {
  const [asOf, setAsOf] = useState(todayPH());
  const [period, setPeriod] = useState(11);
  const [q, setQ] = useState("");
  const [sort, setSort] = useState(DEFAULT_SORT);
  const [open, setOpen] = useState(null);
  const [batch, setBatch] = useState(false);
  const [dedOpen, setDedOpen] = useState(null);     // investment id of the row whose Deduction was clicked
  // pending deductions per investment (loans paid from the cash-out / amounts with remarks)
  const [ded, setDed] = useState({ by_investment: {}, total: 0 });
  useEffect(() => { api.get("/lending/deductions").then(setDed).catch(() => setDed({ by_investment: {}, total: 0 })); }, [tick]);
  const dedOf = (id) => Number(ded.by_investment?.[id] || 0);
  const pg = useServerPage("/lending/cashout-sheet", { as_of: asOf, period: Number(period) || 11, q, sort: sort.key, dir: sort.dir }, tick);
  const t = pg.data?.totals;
  const head = (key, label, right) => <SortHead k={key} label={label} sort={sort} setSort={setSort} right={right} />;
  return (
    <section className="card hr-section">
      <SectionBar>
        <label className="ln-inline">As of <input type="date" className="input" value={asOf} onChange={(e) => e.target.value && setAsOf(e.target.value)} /></label>
        <label className="ln-inline">Period <input type="number" min="1" step="0.5" className="input ln-num" value={period} onChange={(e) => setPeriod(e.target.value)} /> mo</label>
        <input className="input ln-search" type="search" placeholder="Search ref #, investor, ID…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search investors" />
        {/* <button type="button" className="btn btn-sm" onClick={() => setDedOpen(true)}>Deduction</button>   → one button on each row */}
        <button type="button" className="btn btn-primary btn-sm" onClick={() => setBatch(true)}>Cashout</button>
      </SectionBar>
      {t && (
        <div className="ln-co-sum">
          <div><small>Total capital</small><b>{n2(t.total_capital)}</b></div>
          <div><small>Net profit</small><b>{n2(t.profit)}</b></div>
          <div><small>Capital + profit</small><b>{n2(t.pool)}</b></div>
          <div className="is-blue"><small>For shareholders{q ? " (shown)" : ""}</small><b>{n2(t.capital_interest)}</b></div>
          {t.for_management !== null && <div className="is-green"><small>For management</small><b>{n2(t.for_management)}</b></div>}
        </div>
      )}
      <DataTable loading={pg.loading} rows={pg.rows} /* totals={["capital", "share_full", "interest", "capital_interest", "cashed_out"]}  per page → all investors below */ onRow={(r) => setOpen(r.id)}
        empty={q ? "No investor matches the search." : "No active investment."}
        cols={[
          { key: "reference_no", label: head("reference_no", "Ref #"), render: (r) => <><b>{r.reference_no}</b><span className="hr-sub">{fmtDate(r.date_invested)}</span>{/* {r.deposits > 1 && <span className="hr-sub">{r.deposits} deposits</span>} */}</> },
          { key: "name", label: head("name", "Investor"), render: (r) => <>{r.name}{r.code && <span className="hr-sub">{r.code}</span>}</> },
          { key: "capital", label: head("capital", "Capital", true), cls: "n", money: true },
          { key: "share_pct", label: head("share_pct", "Share %", true), cls: "n", render: (r) => Number(r.share_pct).toFixed(4) },
          { key: "share_full", label: "Profit share", cls: "n", money: true },
          { key: "months", label: head("months", "Months", true), cls: "n", render: (r) => `${r.months} · ${Number(r.months_pct).toFixed(2)}%` },
          { key: "interest", label: head("interest", "Interest earned", true), cls: "n", money: true },
          { key: "capital_interest", label: head("capital_interest", "Capital + interest", true), cls: "n", render: (r) => <b>{n2(r.capital_interest)}</b> },
          { key: "cashed_out", label: head("cashed_out", "Cashed out", true), cls: "n", money: true },
          // each investor: his deduction + the button to add / change it
          {
            key: "deduction", label: "Deduction", cls: "n", render: (r) => (
              <span className="ln-ded-cell">
                {dedOf(r.id) ? <span className="ln-ded">{n2(dedOf(r.id))}</span> : <span className="hr-muted">—</span>}
                <button type="button" className="btn btn-sm" onClick={(e) => { e.stopPropagation(); setDedOpen(r.id); }}>Apply</button>
              </span>
            )
          },
          { key: "net", label: "Net", cls: "n", render: (r) => <b>{n2(Number(r.capital_interest) - dedOf(r.id))}</b> },
        ]} />
      {/* totals of ALL investors of the filter (every page), from the server's totals
          share % = their capital ÷ total capital (100% when nothing is searched) · profit share = that % of the net profit */}
      {t && (() => {
        const share = t.total_capital > 0 ? (t.capital / t.total_capital) * 100 : 0;
        return (
          <AllTotals count={pg.pager.total} label="investor(s)" items={[
            ["Capital", t.capital], ["Share %", q ? share : 100], ["Profit share", q ? (share / 100) * t.profit : t.profit],
            ["Interest earned", t.interest], ["Capital + interest", t.capital_interest], ["Cashed out", t.cashed_out],
            ...(q ? [] : [["Deduction", ded.total || 0], ["Net", t.capital_interest - (ded.total || 0)]]),
          ]} />
        );
      })()}
      <Pager {...pg.pager} label="investor(s)" />
      {open && <InvestmentView id={open} notify={notify} onClose={() => setOpen(null)} onChanged={refresh} />}
      {batch && <CashoutBatch asOf={asOf} period={Number(period) || 11} notify={notify} ded={ded} onClose={() => setBatch(false)}
        onDone={(msg) => { notify(msg); setBatch(false); refresh(); }} />}
      {dedOpen && <DeductionModal investmentId={dedOpen} asOf={asOf} period={Number(period) || 11} notify={notify} onClose={() => setDedOpen(null)}
        onChanged={() => { api.get("/lending/deductions").then(setDed).catch(() => { }); }} />}
    </section>
  );
}

/* Cashout popup: every active investor · check who cashes out · Retain capital (only the interest is paid)
   · Retain interest (that % of the interest stays in the fund as capital — default from Settings) */
function CashoutBatch({ asOf, period, notify, onClose, onDone, ded = { by_investment: {} } }) {
  const dedOf = (id) => Number(ded.by_investment?.[id] || 0);
  const [rows, setRows] = useState(null);
  const [pick, setPick] = useState({});
  const [defPct, setDefPct] = useState(30);
  const [headPct, setHeadPct] = useState("30"); // header % → every row
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState("");
  useEffect(() => {
    Promise.all([api.get(`/lending/cashout-sheet?all=1&as_of=${asOf}&period=${period}&sort=name&dir=asc`), api.get("/lending/config").catch(() => ({ retain_interest_pct: 30 }))])
      .then(([sheet, cfg]) => {
        const pct = Number(cfg.retain_interest_pct ?? 30);
        setDefPct(pct);
        setHeadPct(String(pct));
        setRows(sheet.rows);
        setPick(Object.fromEntries(sheet.rows.map((r) => [r.id, { on: false, cap: false, int: false, pct }])));
      })
      .catch(() => setRows([]));
  }, [asOf, period]);
  const set = (id, patch) => setPick((p) => ({ ...p, [id]: { ...p[id], ...patch } }));
  const calc = (r) => {
    const x = pick[r.id] || {};
    const interest = Math.max(0, Number(r.capital_interest) - Number(r.capital));
    const retained = x.int ? Math.round(interest * Number(x.pct || 0)) / 100 : 0;
    const payInt = interest - retained;
    const payCap = x.cap ? 0 : Number(r.capital);
    return { interest, retained, pay: payInt + payCap, left: (x.cap ? Number(r.capital) : 0) + retained };
  };
  const shown = (rows || []).filter((r) => !q.trim() || [r.name, r.code, r.reference_no].some((v) => String(v || "").toLowerCase().includes(q.trim().toLowerCase())));
  const chosen = (rows || []).filter((r) => pick[r.id]?.on);
  const sum = chosen.reduce((a, r) => { const c = calc(r); return { pay: a.pay + c.pay, retained: a.retained + c.retained, left: a.left + c.left, ded: a.ded + dedOf(r.id) }; }, { pay: 0, retained: 0, left: 0, ded: 0 });
  const allOn = shown.length > 0 && shown.every((r) => pick[r.id]?.on);
  const allCap = shown.length > 0 && shown.every((r) => pick[r.id]?.cap);
  const allInt = shown.length > 0 && shown.every((r) => pick[r.id]?.int);
  // check all: the rows shown (after the search) · retain boxes also select the row
  const setAll = (patch) => setPick((p) => ({ ...p, ...Object.fromEntries(shown.map((r) => [r.id, { ...p[r.id], ...patch }])) }));
  const save = () => {
    setBusy(true);
    api.post("/lending/cashout-batch", {
      date: asOf, period,
      items: chosen.map((r) => ({ investment_id: r.id, retain_capital: !!pick[r.id].cap, retain_interest: !!pick[r.id].int, retain_pct: Number(pick[r.id].pct || 0) })),
    })
      // then the pending deductions of the investors cashed out: their loan deductions are posted as loan payments
      .then(async (r) => {
        const ids = chosen.filter((x) => dedOf(x.id) > 0).map((x) => x.id);
        if (!ids.length) return onDone(r.message);
        try {
          const a = await api.post("/lending/deductions/apply", { investment_ids: ids, date: asOf });
          onDone(`${r.message} ${a.message}`);
        } catch (e) {
          onDone(`${r.message} Deductions NOT applied: ${e.message || "error"} · apply them again from Deduction.`);
        }
      })
      .catch(fail(notify)).finally(() => setBusy(false));
  };
  return (
    <Modal title={`Cashout · ${fmtDate(asOf)} · period ${period} mo`} onClose={onClose} size="xxlg"
      footer={<>
        <span className="ln-cb-sum">{chosen.length} selected · pay <b>{n2(sum.pay)}</b>{sum.ded > 0 && <> − deductions <b>{n2(sum.ded)}</b> = net <b>{n2(sum.pay - sum.ded)}</b></>} · retained interest <b>{n2(sum.retained)}</b> · stays invested <b>{n2(sum.left)}</b></span>
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" disabled={busy || !chosen.length} onClick={save}>{busy ? "Saving…" : `Cash out ${n2(sum.pay)}`}</button>
      </>}>
      <SectionBar>
        <input className="input ln-search" type="search" placeholder="Search investor, ID, ref #…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search" />
        <span className="hr-muted">Retain interest default: {defPct}% (Settings)</span>
      </SectionBar>
      <DataTable loading={!rows} rows={shown} empty="No active investment."
        cols={[
          {
            key: "on", label: <input type="checkbox" checked={allOn} onChange={(e) => setAll({ on: e.target.checked })} aria-label="Select all" />, cls: "c",
            render: (r) => <input type="checkbox" checked={!!pick[r.id]?.on} onChange={(e) => set(r.id, { on: e.target.checked })} aria-label={`Cash out ${r.name}`} />
          },
          { key: "name", label: "Investor", render: (r) => <><b>{r.name}</b><span className="hr-sub">{r.reference_no}{r.code ? ` · ${r.code}` : ""}</span></> },
          { key: "capital", label: "Capital", cls: "n", money: true },
          { key: "interest", label: "Interest", cls: "n", render: (r) => n2(calc(r).interest) },
          {
            key: "cap", label: <button type="button" className={`btn btn-sm${allCap ? " btn-primary" : ""}`} title={allCap ? "Click again to clear" : "Retain capital on every investor shown"}
              onClick={() => setAll(allCap ? { cap: false } : { cap: true, on: true })}>Apply All</button>, cls: "c",
            render: (r) => (
              <label className="ln-cb-all">
                <input type="checkbox" checked={!!pick[r.id]?.cap} onChange={(e) => set(r.id, { cap: e.target.checked, on: true })} /> Retain capital
              </label>
            )
          },
          {
            key: "int", label: (
              <span className="ln-cb-int">
                <button type="button" className={`btn btn-sm${allInt ? " btn-primary" : ""}`} title={allInt ? "Click again to clear" : "Retain interest on every investor shown"}
                  onClick={() => setAll(allInt ? { int: false } : { int: true, on: true })}>Apply All</button>
                <input type="number" min="0" max="100" step="1" className="input" value={headPct} aria-label="Retain interest % for everyone"
                  title="Changes the % of every investor shown" onChange={(e) => { setHeadPct(e.target.value); setAll({ pct: e.target.value }); }} />%
              </span>
            ), cls: "c",
            render: (r) => (
              <span className="ln-cb-int">
                <label className="ln-cb-all"><input type="checkbox" checked={!!pick[r.id]?.int} onChange={(e) => set(r.id, { int: e.target.checked, on: true })} /> Retain interest</label>
                <input type="number" min="0" max="100" step="1" className="input" value={pick[r.id]?.pct ?? defPct} disabled={!pick[r.id]?.int}
                  onChange={(e) => set(r.id, { pct: e.target.value })} aria-label="Retain %" />%
              </span>
            )
          },
          { key: "retained", label: "Retained", cls: "n", render: (r) => (pick[r.id]?.on ? n2(calc(r).retained) : "—") },
          { key: "pay", label: "To cash out", cls: "n", render: (r) => (pick[r.id]?.on ? <b>{n2(calc(r).pay)}</b> : "—") },
          { key: "ded", label: "Deduction", cls: "n", render: (r) => (dedOf(r.id) ? <span className="ln-ded">{n2(dedOf(r.id))}</span> : "—") },
          { key: "net", label: "Net", cls: "n", render: (r) => (pick[r.id]?.on ? <b>{n2(calc(r).pay - dedOf(r.id))}</b> : "—") },
          { key: "left", label: "Stays invested", cls: "n", render: (r) => (pick[r.id]?.on ? n2(calc(r).left) : "—") },
        ]} />
    </Modal>
  );
}

/* Deduction: an investor's cash-out pays some of his loans (tick + amount) or an amount with remarks
   · saved as pending · applied (loan payments posted) when he is cashed out with Cashout */
let dedSeq = 0;
function DeductionModal({ investmentId, asOf, period, notify, onClose, onChanged }) {
  const [investors, setInvestors] = useState(null);
  const [invId, setInvId] = useState(investmentId ? String(investmentId) : "");   // the row's investor
  const [loans, setLoans] = useState([]);
  const [pending, setPending] = useState([]);
  const [pickLoan, setPickLoan] = useState({});            // (old: whole-loan amount) not used any more
  const [pickDue, setPickDue] = useState({});              // due id → true · the dues paid from this cash-out
  const [others, setOthers] = useState([]);                 // [{ key, amount, remarks }]
  const [editId, setEditId] = useState(null);              // saved LOAN deduction being changed (its dues ticked again)
  const [editMan, setEditMan] = useState(null);            // saved MANUAL deduction being changed { id, amount, remarks }
  const [busy, setBusy] = useState(false);
  const [loadErr, setLoadErr] = useState("");               // why the loans couldn't be read (shown, never hidden)
  useEffect(() => {
    api.get(`/lending/cashout-sheet?all=1&as_of=${asOf}&period=${period}&sort=name&dir=asc`).then((r) => setInvestors(r.rows)).catch(() => setInvestors([]));
  }, [asOf, period]);
  const loadFor = useCallback((id) => {
    setLoans(null); setPending([]); setPickLoan({}); setPickDue({}); setOthers([]); setLoadErr(""); setEditId(null); setEditMan(null);
    if (!id) return;
    api.get(`/lending/deductions/loans/${id}`).then(setLoans).catch((e) => { setLoans([]); setLoadErr(e.message || "Couldn't read his loans."); });
    api.get(`/lending/deductions?investment_id=${id}`).then((r) => setPending(r.rows || [])).catch((e) => { setPending([]); setLoadErr(e.message || "Couldn't read the saved deductions."); });
  }, []);
  useEffect(() => { loadFor(invId); }, [invId, loadFor]);

  const inv = (investors || []).find((x) => String(x.id) === String(invId));
  // (the deduction being edited doesn't count: its dues are ticked again)
  const pendingOn = (loanId) => pending.filter((p) => String(p.loan_id) === String(loanId) && p.id !== editId).reduce((t, p) => t + Number(p.amount), 0);
  // dues already covered by a saved deduction: the oldest unpaid ones, as far as that amount goes (payments fill dues oldest first)
  const coveredOf = (l) => {
    let left = pendingOn(l.id);
    const out = {};
    for (const d of l.dues || []) { if (left <= 0.004) break; out[d.id] = true; left -= Number(d.amount); }
    return out;
  };
  // tick a due → the unpaid dues before it are ticked too · untick → the ones after it go off (dues are paid in order)
  const tickDue = (l, d, on) => {
    const covered = coveredOf(l);
    const free = (l.dues || []).filter((x) => !covered[x.id]);
    const i = free.findIndex((x) => x.id === d.id);
    setPickDue((p) => {
      const n = { ...p };
      free.forEach((x, j) => { if (on ? j <= i : j >= i) n[x.id] = on; });
      return n;
    });
  };
  const dueTotal = (l) => (l.dues || []).filter((d) => pickDue[d.id]).reduce((t, d) => t + Number(d.amount), 0);
  const items = [
    // each loan: the ticked dues → one deduction (their total) · when applied they become Paid
    ...(loans || []).filter((l) => dueTotal(l) > 0).map((l) => ({
      loan_id: l.id, amount: Math.round(dueTotal(l) * 100) / 100,
      remarks: `Loan ${l.reference_no} · Due #${(l.dues || []).filter((d) => pickDue[d.id]).map((d) => d.due_no).join(", #")}`,
    })),
    ...others.filter((o) => Number(o.amount) > 0).map((o) => ({ loan_id: null, amount: Number(o.amount), remarks: o.remarks.trim() })),
  ];
  const already = pending.filter((p) => p.id !== editId).reduce((t, p) => t + Number(p.amount), 0);
  const adding = items.reduce((t, i) => t + i.amount, 0);
  const gross = Number(inv?.capital_interest || 0);
  const missingRemarks = others.some((o) => Number(o.amount) > 0 && !o.remarks.trim());

  const editing = pending.find((p) => p.id === editId);
  const save = async () => {
    setBusy(true);
    try {
      // the loan being edited → PUT on its saved deduction · everything else → new deductions
      const mine = editing ? items.find((i) => String(i.loan_id) === String(editing.loan_id)) : null;
      if (editing) {
        if (mine) await api.put(`/lending/deductions/${editing.id}`, { amount: mine.amount, remarks: mine.remarks });
        else await api.del(`/lending/deductions/${editing.id}`);                     // every due unticked → removed
      }
      const rest = items.filter((i) => i !== mine);
      if (rest.length) await api.post("/lending/deductions", { investment_id: Number(invId), items: rest });
      notify("Deductions saved.");
      onChanged(); loadFor(invId);
    } catch (e) { fail(notify)(e); }
    finally { setBusy(false); }
  };
  // Edit a saved loan deduction: tick its dues again (they are in its remarks: "… · Due #3, #4")
  const editLoanDed = (p) => {
    const nos = [...String(p.remarks || "").matchAll(/#(\d+)/g)].map((m) => Number(m[1]));
    const l = (loans || []).find((x) => String(x.id) === String(p.loan_id));
    setEditId(p.id);
    setPickDue((cur) => ({ ...cur, ...Object.fromEntries((l?.dues || []).filter((d) => nos.includes(Number(d.due_no))).map((d) => [d.id, true])) }));
  };
  const saveMan = () => {
    setBusy(true);
    api.put(`/lending/deductions/${editMan.id}`, { amount: Number(editMan.amount), remarks: editMan.remarks })
      .then((r) => { notify(r.message); setEditMan(null); onChanged(); loadFor(invId); })
      .catch(fail(notify)).finally(() => setBusy(false));
  };
  const remove = (p) => api.del(`/lending/deductions/${p.id}`).then((r) => { notify(r.message); onChanged(); loadFor(invId); }).catch(fail(notify));

  const opts = (investors || []).map((x) => ({ value: String(x.id), label: `${x.name} · ${x.reference_no}`, hint: n2(x.capital_interest) }));
  return (
    <Modal title={inv ? `Deduction · ${inv.name} · ${inv.reference_no}` : "Cash-out deduction"} onClose={onClose} size="lg"
      footer={<>
        <span className="ln-cb-sum">{inv && <>capital + interest <b>{n2(gross)}</b> − deductions <b>{n2(already + adding)}</b> = net <b>{n2(gross - already - adding)}</b></>}</span>
        <button className="btn" onClick={onClose}>Close</button>
        <button className="btn btn-primary" disabled={busy || !invId || (!items.length && !editing) || missingRemarks} onClick={save}>{busy ? "Saving…" : `Save deduction${adding ? ` ${n2(adding)}` : ""}`}</button>
      </>}>
      <div className="ln-ded-modal">
        {/* opened from the investor's row: no picker needed */}
        {!investmentId && (
          <Field label="Investor" wide>
            <SearchSelect value={invId} onChange={(v) => setInvId(v ? String(v) : "")} options={opts} searchPlaceholder="Search investor…" aria-label="Investor" />
          </Field>
        )}

        {invId && (
          <>
            {/* both ways together: via his loans (tick the dues) + manual amounts with remarks */}
            <h6>Via loans · tick the dues paid from this cash-out{editing ? ` · editing ${editing.reference_no}` : ""}</h6>
            {loadErr && <div className="alert-error" role="alert">{loadErr}</div>}
            {loans === null ? <p className="hr-muted">Loading his loans…</p> : loans.length === 0 ? (!loadErr && <p className="hr-muted">No loan with a balance.</p>) : (
              loans.map((l) => {
                const covered = coveredOf(l);
                return (
                  <div key={l.id} className="ln-ded-loan">
                    <div className="ln-ded-loan-head">
                      <b>{l.reference_no}</b>
                      <span className="hr-muted">balance {n2(l.balance)}</span>
                      <span className="ln-ded-loan-tot">{dueTotal(l) > 0 ? <>deduct <b>{n2(dueTotal(l))}</b></> : null}</span>
                    </div>
                    <table className="ln-ded-table">
                      <thead><tr><th /><th>Due #</th><th>Due date</th><th className="n">Amount</th><th /></tr></thead>
                      <tbody>
                        {(l.dues || []).map((d) => (
                          <tr key={d.id} className={pickDue[d.id] ? "is-on" : ""}>
                            <td><input type="checkbox" checked={!!pickDue[d.id] || !!covered[d.id]} disabled={!!covered[d.id]}
                              onChange={(e) => tickDue(l, d, e.target.checked)} aria-label={`Due #${d.due_no}`} /></td>
                            <td>#{d.due_no}</td>
                            <td>{fmtDate(d.due_date)}</td>
                            <td className="n">{n2(d.amount)}</td>
                            <td className="hr-muted">{covered[d.id] ? "already deducted" : ""}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                );
              })
            )}
            <div className="ln-ded-head">
              <h6>Manual amount · with remarks</h6>
              <button type="button" className="btn btn-sm" onClick={() => setOthers((o) => [...o, { key: ++dedSeq, amount: "", remarks: "" }])}>+ Add amount</button>
            </div>
            {others.map((o) => (
              <div key={o.key} className="ln-ded-other">
                <input type="number" min="0.01" step="0.01" className="input ta-right" placeholder="0.00" value={o.amount}
                  onChange={(e) => setOthers((list) => list.map((x) => (x.key === o.key ? { ...x, amount: e.target.value } : x)))} />
                <input className="input" maxLength={255} placeholder="Remarks (required)" value={o.remarks}
                  onChange={(e) => setOthers((list) => list.map((x) => (x.key === o.key ? { ...x, remarks: e.target.value } : x)))} />
                <button type="button" className="btn btn-sm" onClick={() => setOthers((list) => list.filter((x) => x.key !== o.key))}>Remove</button>
              </div>
            ))}

            {pending.length > 0 && (
              <>
                <h6>Saved deductions · applied when he is cashed out</h6>
                <table className="ln-ded-table">
                  <thead><tr><th>For</th><th>Remarks</th><th className="n">Amount</th><th /></tr></thead>
                  <tbody>
                    {pending.map((p) => (editMan?.id === p.id ? (
                      <tr key={p.id} className="is-on">
                        <td>Manual</td>
                        <td><input className="input" maxLength={255} value={editMan.remarks} onChange={(e) => setEditMan({ ...editMan, remarks: e.target.value })} /></td>
                        <td className="n"><input type="number" min="0.01" step="0.01" className="input ta-right" value={editMan.amount} onChange={(e) => setEditMan({ ...editMan, amount: e.target.value })} /></td>
                        <td className="n ln-ded-acts">
                          <button type="button" className="btn btn-sm" onClick={() => setEditMan(null)}>Cancel</button>
                          <button type="button" className="btn btn-sm btn-primary" disabled={busy || !(Number(editMan.amount) > 0) || !editMan.remarks.trim()} onClick={saveMan}>Save</button>
                        </td>
                      </tr>
                    ) : (
                      <tr key={p.id} className={p.id === editId ? "is-on" : ""}>
                        <td>{p.reference_no ? <b>Loan {p.reference_no}</b> : "Manual"}</td>
                        <td>{p.remarks || "—"}</td>
                        <td className="n">{n2(p.amount)}</td>
                        <td className="n ln-ded-acts">
                          {p.loan_id
                            ? (p.id === editId
                              ? <button type="button" className="btn btn-sm" onClick={() => { setEditId(null); setPickDue({}); }}>Cancel edit</button>
                              : <button type="button" className="btn btn-sm" onClick={() => editLoanDed(p)}>Edit</button>)
                            : <button type="button" className="btn btn-sm" onClick={() => setEditMan({ id: p.id, amount: String(p.amount), remarks: p.remarks || "" })}>Edit</button>}
                          <button type="button" className="btn btn-sm" onClick={() => remove(p)}>Remove</button>
                        </td>
                      </tr>
                    )))}
                  </tbody>
                </table>
              </>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

/** server pagination: only one page is read from the database · { rows, total, page, per_page } from the API */
function useServerPage(url, params, tick, initialPerPage = 25) {
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(initialPerPage);
  const [data, setData] = useState(null);
  const key = JSON.stringify(params);
  useEffect(() => { setPage(1); }, [key, perPage]);
  useEffect(() => {
    setData(null);
    const t = setTimeout(() => {
      const qs = new URLSearchParams({ page, per_page: perPage });
      Object.entries(params).forEach(([k, v]) => { if (v !== "" && v !== null && v !== undefined) qs.set(k, String(v).trim()); });
      // the server's error is kept (shown by the list) instead of looking like "no rows"
      api.get(`${url}?${qs}`).then(setData).catch((e) => setData({ rows: [], total: 0, page: 1, per_page: perPage, error: e?.message || "Couldn't load." }));
    }, params.q ? 300 : 0);
    return () => clearTimeout(t);
  }, [url, key, page, perPage, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const total = data?.total || 0;
  const cur = data?.page || page;
  return {
    data, loading: !data, rows: data?.rows || [],
    pager: { page: cur, setPage, perPage, setPerPage, pages: Math.max(1, Math.ceil(total / perPage)), from: (cur - 1) * perPage, total },
  };
}

/** stretch the table's scroll box down to the bottom of the screen (no empty space under it) */
function useFitTable() {
  const ref = useRef(null);
  useEffect(() => {
    const root = ref.current;
    if (!root) return undefined;
    let raf = 0;
    const fit = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const box = [...root.querySelectorAll("*")].find((el) => {
          const o = getComputedStyle(el).overflowY;
          return (o === "auto" || o === "scroll") && el.querySelector("table");
        });
        if (!box) return;
        const sec = box.closest("section") || root;
        const below = sec.getBoundingClientRect().bottom - box.getBoundingClientRect().bottom;
        box.style.maxHeight = `${Math.max(240, window.innerHeight - box.getBoundingClientRect().top - below - 16)}px`;
      });
    };
    const mo = new MutationObserver(fit);
    mo.observe(root, { childList: true, subtree: true });
    window.addEventListener("resize", fit);
    fit();
    return () => { cancelAnimationFrame(raf); mo.disconnect(); window.removeEventListener("resize", fit); };
  }, []);
  return ref;
}

const fail = (notify) => (e) => notify(e.message || "Couldn't save.", "error");

/* members + active employees (an employee becomes a member on his first investment / loan) · value = row.key ("m12" member, "e34" employee) */
function MemberSelect({ members, value, onChange }) {
  const options = members.filter((m) => m.is_active).map((m) => ({
    value: m.key, label: `${m.code ? `${m.code} · ` : ""}${m.name} · ${m.member_type === "employee" ? "Employee" : "Outside"}`,
  }));
  return <SearchSelect value={value} onChange={(v) => onChange(v ? String(v) : "")} options={options} searchPlaceholder="Search employee or member..." aria-label="Member" />;
}
const who = (key) => (String(key).startsWith("e") ? { employee_id: Number(String(key).slice(1)), member_id: null } : { member_id: Number(String(key).slice(1)), employee_id: null });

/** footer: totals of ALL the rows of the filter (every page), from the server */
function AllTotals({ count, label, items }) {
  return (
    <div className="ln-alltot">
      <span className="ln-alltot-title">Total · all {count} {label}</span>
      {items.map(([l, v]) => <span key={l} className="ln-alltot-item"><small>{l}</small><b>{n2(v)}</b></span>)}
    </div>
  );
}

/** section toolbar: filters, search and the main button on ONE line */
function SectionBar({ children }) {
  return <header className="ln-head">{children}</header>;
}

/** filter chips: [[value, label, count?]] */
function Chips({ value, onChange, options, label, tones }) {
  return (
    <div className="ln-chips" role="radiogroup" aria-label={label}>
      {options.map(([v, l, n]) => (
        <button key={l} type="button" role="radio" aria-checked={value === v} className={`${value === v ? "is-on" : ""}${tones ? ` ln-st is-${v || "all"}` : ""}`} onClick={() => onChange(v)}>
          {l}{n !== undefined && <em>{n}</em>}
        </button>
      ))}
    </div>
  );
}

/* =====================================================================
   INVESTMENTS
   ===================================================================== */
function Investments({ notify, lk, refresh, tick }) {
  const [status, setStatus] = useState("active");
  const [modal, setModal] = useState(null);
  const [q, setQ] = useState("");
  const [sort, setSort] = useState(DEFAULT_SORT);
  const pg = useServerPage("/lending/investments", { status, q, sort: sort.key, dir: sort.key ? sort.dir : "" }, tick);
  const head = (key, label, right) => <SortHead k={key} label={label} sort={sort} setSort={setSort} right={right} />;
  const done = (msg) => { notify(msg); setModal(null); refresh(); };

  return (
    <section className="card hr-section">
      <SectionBar>
        <Chips label="Status" value={status} onChange={setStatus} options={[["active", "Active"], ["closed", "Closed"], ["", "All"]]} />
        <input className="input ln-search" type="search" placeholder="Search ref #, investor, ID…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search investments" />
        <button type="button" className="btn btn-primary btn-sm" onClick={() => setModal({ type: "invest" })}>New investment</button>
      </SectionBar>
      <DataTable loading={pg.loading} rows={pg.rows} empty={q ? "No investment matches the search." : undefined} onRow={(r) => setModal({ type: "view", id: r.id })}
        cols={[
          { key: "reference_no", label: head("reference_no", "Ref #"), render: (r) => <><b>{r.reference_no}</b><span className="hr-sub">{fmtDate(r.date_invested)}</span></> },
          { key: "member", label: head("member", "Investor"), render: (r) => r.member?.name },
          { key: "rate", label: head("interest", "Interest"), render: rateText },
          { key: "principal_balance", label: head("principal_balance", "Invested", true), cls: "n", money: true },
          { key: "earned", label: "Earned to date", cls: "n", render: (r) => (r.today ? n2(r.today.interest_earned) : n2(r.total_interest_earned)) },
          { key: "value", label: "Cash-out value today", cls: "n", render: (r) => (r.today ? <b>{n2(r.today.cashout_value)}</b> : "—") },
          { key: "lock", label: "", render: (r) => (r.today?.in_lock_in ? <span className="hr-sub">lock-in until {fmtDate(r.today.lock_in_ends)}</span> : null) },
          { key: "status", label: head("status", "Status"), render: (r) => <Badge status={r.status} /> },
        ]} />
      {pg.data?.totals && (
        <AllTotals count={pg.pager.total} label="investment(s)" items={[
          ["Invested", pg.data.totals.invested], ["Earned to date", pg.data.totals.earned], ["Cash-out value today", pg.data.totals.value],
        ]} />
      )}
      <Pager {...pg.pager} label="investment(s)" />
      {modal?.type === "invest" && <InvestModal lk={lk} onClose={() => setModal(null)} onDone={done} onFail={fail(notify)} />}
      {modal?.type === "view" && <InvestmentView id={modal.id} notify={notify} onClose={() => setModal(null)} onChanged={refresh} />}
    </section>
  );
}

function InvestModal({ lk, onClose, onDone, onFail }) {
  const settings = lk.settings.filter((s) => s.applies_to === "investment" && s.is_active);
  const def = settings.find((s) => s.is_default) || settings[0];
  const [f, set, setF] = useForm({
    member_id: "", amount: "", date_invested: todayPH(), lending_setting_id: def ? String(def.id) : "",
    interest_type: def?.interest_type || "per_month", interest_rate: def?.interest_rate ?? 0.01, fixed_interest: def?.fixed_interest ?? 0, lock_in_days: def?.lock_in_days ?? 0,
  });
  const pick = (id) => {
    const s = settings.find((x) => String(x.id) === id);
    setF((p) => ({ ...p, lending_setting_id: id, ...(s && { interest_type: s.interest_type, interest_rate: s.interest_rate, fixed_interest: s.fixed_interest, lock_in_days: s.lock_in_days }) }));
  };
  const amt = Number(f.amount) || 0;
  const month = f.interest_type === "per_day" ? amt * f.interest_rate * 30 : f.interest_type === "per_month" ? amt * f.interest_rate : 0;
  return (
    <Modal title="New investment" onClose={onClose} size="lg"
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={!f.member_id || !(amt > 0)}
        onClick={() => api.post("/lending/investments", { ...f, ...who(f.member_id), lending_setting_id: f.lending_setting_id ? Number(f.lending_setting_id) : null }).then((r) => onDone(r.message)).catch(onFail)}>Save</button></>}>
      <div className="hr-form">
        <Field label="Investor" wide><MemberSelect members={lk.members} value={f.member_id} onChange={(v) => set("member_id", v)} /></Field>
        <Field label="Amount"><input type="number" min="1" className="input" value={f.amount} onChange={set("amount")} /></Field>
        <Field label="Date invested"><input type="date" className="input" value={f.date_invested} onChange={set("date_invested")} /></Field>
        <Field label="Plan">
          <select className="input" value={f.lending_setting_id} onChange={(e) => pick(e.target.value)}>
            <option value="">Custom</option>
            {settings.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </Field>
        <Field label="Interest">
          <select className="input" value={f.interest_type} onChange={set("interest_type")}>
            <option value="per_month">Per month</option><option value="per_day">Per day</option><option value="fixed">Fixed amount</option>
          </select>
        </Field>
        {f.interest_type === "fixed"
          ? <Field label="Fixed interest"><input type="number" min="0" className="input" value={f.fixed_interest} onChange={set("fixed_interest")} /></Field>
          : <Field label="Rate" hint="0.01 = 1%"><input type="number" step="0.0001" min="0" className="input" value={f.interest_rate} onChange={set("interest_rate")} /></Field>}
        <Field label="Lock-in days" hint="Cash-out before this = no interest"><input type="number" min="0" className="input" value={f.lock_in_days} onChange={set("lock_in_days")} /></Field>
      </div>
      {amt > 0 && f.interest_type !== "fixed" && (
        <p className="hr-note">Earns about <b>{n2(month)}</b> every 30 days ({n2(month / 30)} a day) while invested. Cash out anytime: interest is counted to the day.</p>
      )}
    </Modal>
  );
}

const TXN_LABEL = { deposit: "Deposit", top_up: "Top-up", interest: "Interest", cashout_interest: "Cash-out · interest", cashout_principal: "Cash-out · principal" };

function InvestmentView({ id, notify, onClose, onChanged }) {
  const [asOf, setAsOf] = useState(todayPH());
  const [data, setData] = useState(null);
  const [mode, setMode] = useState(null); // top-up | cashout
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(todayPH());
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => { api.get(`/lending/investments/${id}?as_of=${asOf}`).then(setData).catch(() => setData(false)); }, [id, asOf]);
  useEffect(() => { load(); }, [load]);

  // cash-out = the capital-share formula (capital ÷ total capital × net profit × months ÷ period)
  const [period, setPeriod] = useState(11);
  const [share, setShare] = useState(null);
  useEffect(() => {
    if (mode !== "cashout" || !date) { setShare(null); return undefined; }
    setShare(null);
    const t = setTimeout(() => api.get(`/lending/investments/${id}/share?as_of=${date}&period=${Number(period) || 11}`).then(setShare).catch(() => setShare(false)), 250);
    return () => clearTimeout(t);
  }, [mode, date, period, id]);
  const submit = () => {
    const url = mode === "top-up" ? `/lending/investments/${id}/top-up` : `/lending/investments/${id}/cashout-share`;
    setBusy(true);
    api.post(url, { amount: amount === "" ? null : Number(amount), date, ...(mode === "cashout" && { period: Number(period) || 11 }) })
      .then((r) => { notify(r.message); setMode(null); setAmount(""); load(); onChanged(); })
      .catch(fail(notify))
      .finally(() => setBusy(false));
  };
  const inv = data?.investment;
  const p = data?.preview;
  const txns = inv?.transactions || [];
  const active = inv?.status === "active";

  return (
    <Modal title={inv ? `Investment ${inv.reference_no}` : "Investment"} onClose={onClose} size="lg"
      footer={<button className="btn" onClick={onClose}>Close</button>}>
      {data === null && <p className="hr-muted">Loading…</p>}
      {data === false && <p className="hr-muted">Couldn't load this investment.</p>}
      {inv && (
        <div className="ln-view">
          {/* who + value */}
          <section className="ln-hero">
            <div className="ln-hero-who">
              <small>Investor</small>
              <b>{inv.member?.name || "—"}</b>
              <div className="ln-hero-tags">
                <Badge status={inv.status} />
                {inv.member?.code && <span>{inv.member.code}</span>}
                <span>{rateText(inv)}</span>
                <span>since {fmtDate(inv.date_invested)}</span>
              </div>
            </div>
            <div className="ln-hero-bal">
              <small>{active ? `Cash-out value · ${fmtDate(asOf)}` : "Total cashed out"}</small>
              <b>{n2(active && p ? p.cashout_value : inv.total_cashed_out)}</b>
              {active && p && <span>{n2(inv.principal_balance)} principal + {n2(p.interest_earned)} interest</span>}
            </div>
          </section>

          {/* the numbers */}
          <div className="ln-tiles">
            <div><small>Total put in</small><b>{n2(inv.total_invested)}</b><span>{txns.length} deposit / top-up{txns.length === 1 ? "" : "s"}</span></div>
            <div><small>Principal now</small><b>{n2(inv.principal_balance)}</b><span>still invested</span></div>
            <div><small>Interest earned</small><b>{n2(active && p ? p.interest_earned : inv.total_interest_earned)}</b><span>{active && p ? `${p.days_invested} day(s) invested` : ""}</span></div>
            <div><small>Cashed out</small><b>{n2(inv.total_cashed_out)}</b><span>{inv.closed_at ? `closed ${fmtDate(inv.closed_at)}` : "so far"}</span></div>
          </div>

          {/* what to do now */}
          {active && p && (
            <section className="ln-act">
              <header>
                <b>{mode === "top-up" ? "Add a top-up" : mode === "cashout" ? "Cash out" : "Top up or cash out"}</b>
                <span>{mode === "cashout" ? "Leave the amount empty to cash out everything and close the investment." : "Interest is counted to the day."}</span>
              </header>
              {!mode ? (
                <div className="ln-act-row">
                  <Field label="Value if cashed out on">
                    <input type="date" className="input" value={asOf} min={String(inv.last_accrual_date).slice(0, 10)} onChange={(e) => setAsOf(e.target.value)} />
                  </Field>
                  <div className="ln-act-btns">
                    <button type="button" className="btn" onClick={() => { setMode("top-up"); setDate(todayPH()); }}>Top up</button>
                    <button type="button" className="btn btn-primary" onClick={() => { setMode("cashout"); setDate(asOf); }}>Cash out</button>
                  </div>
                </div>
              ) : (
                <>
                  {mode === "cashout" && (
                    <div className="ln-co">
                      {share === null && <div><span>Computing…</span></div>}
                      {share === false && <div><span>Couldn't compute the interest.</span></div>}
                      {share && (
                        <>
                          <div><span>Capital</span><b>{n2(share.capital)}</b></div>
                          <div><span>Capital share · {n2(share.total_invested)} ÷ {n2(share.total_capital)} total capital</span><b>{Number(share.share_pct).toFixed(4)}%</b></div>
                          <div><span>Profit share · {Number(share.share_pct).toFixed(4)}% × {n2(share.profit)} net profit</span><b>{n2(share.share_full)}</b></div>
                          {share.deposits.map((d, i) => (
                            <div key={i} className="is-sub"><span>{fmtDate(d.date)} · {n2(d.amount)} · {d.months} of {share.period_months} month(s)</span><b>{Number(d.pct).toFixed(4)}%</b></div>
                          ))}
                          <div><span>Interest earned{share.already_credited > 0 ? ` (less ${n2(share.already_credited)} already credited)` : ""}</span><b>{n2(share.interest)}</b></div>
                          <div className="is-total"><span>Total cash-out · {fmtDate(share.as_of)}</span><b>{n2(share.total)}</b></div>
                        </>
                      )}
                    </div>
                  )}
                  <div className="ln-act-row is-pay">
                    <Field label={mode === "top-up" ? "Top-up amount" : "Cash-out amount"}>
                      <input type="number" min="0.01" step="0.01" className="input" value={amount} onChange={(e) => setAmount(e.target.value)}
                        placeholder={mode === "cashout" ? `All · ${n2(share?.total ?? 0)}` : "0.00"} autoFocus />
                    </Field>
                    {mode === "cashout" && (
                      <Field label="Period (months)"><input type="number" min="1" step="0.5" className="input" value={period} onChange={(e) => setPeriod(e.target.value)} /></Field>
                    )}
                    <Field label="Date"><input type="date" className="input" value={date} min={mode === "cashout" ? String(inv.last_accrual_date).slice(0, 10) : undefined}
                      onChange={(e) => { setDate(e.target.value); if (mode === "cashout" && e.target.value) setAsOf(e.target.value); }} /></Field>
                    <div className="ln-act-btns">
                      <button type="button" className="btn" onClick={() => { setMode(null); setAmount(""); }} disabled={busy}>Back</button>
                      <button type="button" className="btn btn-primary" onClick={submit} disabled={busy || (mode === "top-up" && !(Number(amount) > 0)) || (mode === "cashout" && !share)}>
                        {mode === "top-up" ? "Save top-up" : amount ? `Cash out ${n2(amount)}` : `Cash out ${n2(share?.total ?? 0)}`}
                      </button>
                    </div>
                  </div>
                </>
              )}
              {p.in_lock_in && <p className="hr-note is-warn">Still in the lock-in until {fmtDate(p.lock_in_ends)}: cashing out now pays the principal only.</p>}
            </section>
          )}

          {/* statement */}
          <div className="ln-lists">
            <div className="ln-seg" role="tablist">
              <button type="button" className="is-on">Statement ({txns.length})</button>
            </div>
            {!txns.length ? <p className="ln-none">No transaction yet.</p> : (
              <DataTable rows={txns} totals={["amount"]} cols={[
                { key: "txn_date", label: "Date", render: (t) => fmtDate(t.txn_date) },
                { key: "txn_type", label: "Type", render: (t) => <span className={`ln-txn is-${t.txn_type}`}>{TXN_LABEL[t.txn_type] || t.txn_type.replace(/_/g, " ")}</span> },
                { key: "remarks", label: "Reference", cls: "wrap", render: (t) => <>{String(t.remarks || "—").split(" · ")[0]}{t.days ? <span className="hr-sub">{t.days} day(s)</span> : null}</> },
                { key: "amount", label: "Amount", cls: "n", money: true },
                { key: "principal_after", label: "Principal after", cls: "n", money: true },
                { key: "interest_after", label: "Interest after", cls: "n", money: true },
              ]} />
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}

/* =====================================================================
   LOANS
   ===================================================================== */
/* Loans: "Per loan" (one row per loan) or "Per borrower" (one row per borrower, all his loans summed · click → his loans in tabs) */
function Loans(props) {
  const [view, setView] = useState("loan");
  const sw = <Chips label="View" value={view} onChange={setView} options={[["loan", "Per loan"], ["borrower", "Per borrower"]]} />;
  return view === "borrower" ? <Borrowers {...props} viewSwitch={sw} /> : <LoanList {...props} viewSwitch={sw} />;
}

function LoanList({ notify, lk, refresh, tick, viewSwitch }) {
  const [status, setStatus] = useState("");
  const [modal, setModal] = useState(null);
  const [q, setQ] = useState("");
  const [sort, setSort] = useState(DEFAULT_SORT);
  const pg = useServerPage("/lending/loans", { status, q, sort: sort.key, dir: sort.key ? sort.dir : "" }, tick);
  const head = (key, label, right) => <SortHead k={key} label={label} sort={sort} setSort={setSort} right={right} />;
  const done = (msg) => { notify(msg); setModal(null); refresh(); };

  return (
    <section className="card hr-section">
      <SectionBar>
        {viewSwitch}
        <Chips label="Status" value={status} onChange={setStatus} tones
          options={[["", "All"], ["pending", "Pending"], ["approved", "Approved"], ["released", "Released"], ["paid", "Paid"], ["rejected", "Rejected"], ["cancelled", "Cancelled"]]} />
        <input className="input ln-search" type="search" placeholder="Search LN #, borrower, ID…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search loans" />
        <PrintButtons notify={notify} name={`LOANS-${todayPH()}`} url={`/print/lending-loans?${listQs({ view: "loan", status, q: q.trim(), sort: sort.key, dir: sort.dir })}`} />
        <button type="button" className="btn btn-primary btn-sm" onClick={() => setModal({ type: "apply" })}>New loan</button>
      </SectionBar>
      <DataTable loading={pg.loading} rows={pg.rows} empty={q ? "No loan matches the search." : undefined} onRow={(r) => setModal({ type: "view", id: r.id })} /* totals={["principal", "total_payable", "total_paid", "balance"]}  per page → all loans below */
        cols={[
          { key: "reference_no", label: head("reference_no", "Ref #"), render: (r) => <><b>{r.reference_no}</b><span className="hr-sub">{r.date_released ? fmtDate(r.date_released) : "not released"}</span></> },
          { key: "member", label: head("member", "Borrower"), render: (r) => r.member?.name },
          { key: "rate", label: head("interest", "Interest"), render: rateText },
          // { key: "term", label: head("term", "Term"), render: termText },   // hidden
          { key: "principal", label: head("principal", "Principal", true), cls: "n", money: true },
          // interest of the whole loan (principal + interest = payable)
          { key: "total_interest", label: "Interest amount", cls: "n", render: (r) => n2(r.total_interest ?? Math.max(0, Number(r.total_payable) - Number(r.principal))) },
          { key: "total_payable", label: head("total_payable", "Payable", true), cls: "n", money: true },
          { key: "amount_per_due", label: head("amount_per_due", "Per due", true), cls: "n", money: true },
          { key: "total_paid", label: head("total_paid", "Paid", true), cls: "n", money: true },
          { key: "balance", label: head("balance", "Balance", true), cls: "n", money: true },
          { key: "deduction_mode", label: head("deduction_mode", "Pay by"), render: (r) => (r.deduction_mode === "payroll" ? "Payroll" : "Manual") },
          { key: "status", label: head("status", "Status"), render: (r) => <LoanStatus status={r.status} /> },
          { key: "print", label: "", cls: "n", render: (r) => <PrintButtons small notify={notify} name={`LOAN-${r.reference_no}`} url={`/print/loan/${r.id}`} /> },
        ]} />
      {pg.data?.totals && (
        <AllTotals count={pg.pager.total} label="loan(s)" items={[
          ["Principal", pg.data.totals.principal],
          ["Interest amount", pg.data.totals.total_interest ?? Number(pg.data.totals.total_payable) - Number(pg.data.totals.principal)],
          ["Payable", pg.data.totals.total_payable], ["Paid", pg.data.totals.total_paid], ["Balance", pg.data.totals.balance],
        ]} />
      )}
      <Pager {...pg.pager} label="loan(s)" />
      {modal?.type === "apply" && <LoanApply lk={lk} onClose={() => setModal(null)} onDone={done} onFail={fail(notify)} />}
      {modal?.type === "view" && <LoanView id={modal.id} notify={notify} onClose={() => setModal(null)} onChanged={refresh} />}
    </section>
  );
}

/* one row per borrower: all his loans summed (server: GET /lending/borrowers) */
function Borrowers({ notify, lk, refresh, tick, viewSwitch }) {
  const [status, setStatus] = useState("");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState({ key: "balance", dir: "desc" });
  const [open, setOpen] = useState(null);          // borrower row
  const [apply, setApply] = useState(false);
  const pg = useServerPage("/lending/borrowers", { status, q, sort: sort.key, dir: sort.dir }, tick);
  const head = (key, label, right) => <SortHead k={key} label={label} sort={sort} setSort={setSort} right={right} />;
  const t = pg.data?.totals;
  return (
    <section className="card hr-section">
      <SectionBar>
        {viewSwitch}
        <Chips label="Status" value={status} onChange={setStatus} tones
          options={[["", "All"], ["pending", "Pending"], ["approved", "Approved"], ["released", "Released"], ["paid", "Paid"], ["rejected", "Rejected"], ["cancelled", "Cancelled"]]} />
        <input className="input ln-search" type="search" placeholder="Search borrower, ID, LN #…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search borrowers" />
        <PrintButtons notify={notify} name={`LOANS-PER-BORROWER-${todayPH()}`} url={`/print/lending-loans?${listQs({ view: "borrower", status, q: q.trim(), sort: sort.key, dir: sort.dir })}`} />
        <button type="button" className="btn btn-primary btn-sm" onClick={() => setApply(true)}>New loan</button>
      </SectionBar>
      <DataTable loading={pg.loading} rows={pg.rows} empty={q ? "No borrower matches the search." : "No loan."} onRow={(r) => setOpen(r)}
        cols={[
          { key: "name", label: head("name", "Borrower"), render: (r) => <><b>{r.name}</b><span className="hr-sub">{[r.code, r.member_type === "employee" ? "Employee" : "Outside"].filter(Boolean).join(" · ")}</span></> },
          { key: "loans", label: head("loans", "Loans", true), cls: "n", render: (r) => <><b>{Number(r.loans)}</b>{Number(r.open_loans) > 0 && <span className="hr-sub">{Number(r.open_loans)} open</span>}</> },
          { key: "refs", label: "Loan #", cls: "wrap", render: (r) => <span className="ln-refs">{r.refs}</span> },
          { key: "last_released", label: head("last_released", "Last released"), render: (r) => (r.last_released ? fmtDate(r.last_released) : "—") },
          { key: "principal", label: head("principal", "Principal", true), cls: "n", money: true },
          { key: "total_payable", label: head("total_payable", "Payable", true), cls: "n", money: true },
          { key: "total_paid", label: head("total_paid", "Paid", true), cls: "n", money: true },
          { key: "balance", label: head("balance", "Balance", true), cls: "n", render: (r) => <b>{n2(r.balance)}</b> },
          { key: "print", label: "", cls: "n", render: (r) => <PrintButtons small notify={notify} name={`BORROWER-${String(r.name).replace(/[^A-Za-z0-9]+/g, "_")}`} url={`/print/lending-borrower/${r.id}`} /> },
        ]} />
      {t && (
        <AllTotals count={pg.pager.total} label={`borrower(s) · ${Number(t.loans)} loan(s)`} items={[
          ["Principal", t.principal], ["Payable", t.total_payable], ["Paid", t.total_paid], ["Balance", t.balance],
        ]} />
      )}
      <Pager {...pg.pager} label="borrower(s)" />
      {open && <BorrowerView row={open} notify={notify} onClose={() => setOpen(null)} onChanged={refresh} />}
      {apply && <LoanApply lk={lk} onClose={() => setApply(false)} onDone={(msg) => { notify(msg); setApply(false); refresh(); }} onFail={fail(notify)} />}
    </section>
  );
}

/* a borrower's loans in tabs: "All loans" (summed) + one tab per loan (the same loan screen: schedule, payments, pay, print) */
function BorrowerView({ row, notify, onClose, onChanged }) {
  const [loans, setLoans] = useState(null);
  const [tab, setTab] = useState("all");
  const [tick, setTick] = useState(0);
  useEffect(() => {
    api.get(`/lending/loans?member_id=${row.id}`).then((r) => setLoans(Array.isArray(r) ? r : r.rows || [])).catch(() => setLoans([]));
  }, [row.id, tick]);
  const changed = () => { setTick((x) => x + 1); onChanged(); };
  const sum = (k) => (loans || []).reduce((t, l) => t + Number(l[k] || 0), 0);
  const tabs = [["all", `All loans (${loans ? loans.length : "…"})`], ...(loans || []).map((l) => [String(l.id), l.reference_no])];
  return (
    <Modal title={`Borrower · ${row.name}${row.code ? ` · ${row.code}` : ""}`} onClose={onClose} size="xxlg"
      footer={<>
        <PrintButtons notify={notify} name={`BORROWER-${String(row.name).replace(/[^A-Za-z0-9]+/g, "_")}`} url={`/print/lending-borrower/${row.id}`} />
        <button className="btn btn-primary" onClick={onClose}>Close</button>
      </>}>
      <div className="ln-bv">
        <div className="ln-bv-tabs" role="tablist">
          {tabs.map(([v, l]) => {
            const loan = (loans || []).find((x) => String(x.id) === v);
            return (
              <button key={v} type="button" role="tab" aria-selected={tab === v} className={tab === v ? "is-on" : ""} onClick={() => setTab(v)}>
                {l}{loan && <i className={`ln-bv-dot is-${loan.status}`} title={loan.status} />}
              </button>
            );
          })}
        </div>
        {loans === null && <p className="hr-muted">Loading…</p>}
        {loans && tab === "all" && (
          <>
            <div className="ln-tiles">
              <div><small>Loans</small><b>{loans.length}</b><span>{loans.filter((l) => l.status === "released").length} open</span></div>
              <div><small>Principal</small><b>{n2(sum("principal"))}</b></div>
              <div><small>Paid</small><b>{n2(sum("total_paid"))}</b><span>of {n2(sum("total_payable"))} payable</span></div>
              <div><small>Balance</small><b>{n2(sum("balance"))}</b></div>
            </div>
            <DataTable rows={loans} totals={["principal", "total_payable", "total_paid", "balance"]} onRow={(l) => setTab(String(l.id))} cols={[
              { key: "reference_no", label: "Loan #", render: (l) => <><b>{l.reference_no}</b><span className="hr-sub">{l.date_released ? fmtDate(l.date_released) : "not released"}</span></> },
              { key: "rate", label: "Interest", render: rateText },
              { key: "term", label: "Term", render: termText },
              { key: "principal", label: "Principal", cls: "n", money: true },
              { key: "total_payable", label: "Payable", cls: "n", money: true },
              { key: "amount_per_due", label: "Per due", cls: "n", money: true },
              { key: "total_paid", label: "Paid", cls: "n", money: true },
              { key: "balance", label: "Balance", cls: "n", money: true },
              { key: "deduction_mode", label: "Pay by", render: (l) => (l.deduction_mode === "payroll" ? "Payroll" : "Manual") },
              { key: "status", label: "Status", render: (l) => <LoanStatus status={l.status} /> },
            ]} />
          </>
        )}
        {loans && tab !== "all" && <LoanView key={tab} id={Number(tab)} notify={notify} onClose={onClose} onChanged={changed} embedded />}
      </div>
    </Modal>
  );
}

/** Print / PDF + Excel buttons for any /print/... url (made on the server) · the PDF opens in a popup · small = in a table row */
function PrintButtons({ url, name, notify, small = false }) {
  const [busy, setBusy] = useState("");
  const [pdf, setPdf] = useState(null);
  const go = async (fmt, e) => {
    e?.stopPropagation();
    setBusy(fmt);
    try {
      const blob = await apiBlob(`${url}${url.includes("?") ? "&" : "?"}format=${fmt}`);
      const file = `${name}.${fmt}`;
      if (fmt === "pdf") setPdf({ url: URL.createObjectURL(new Blob([blob], { type: "application/pdf" })), name: file });
      else {
        const u = URL.createObjectURL(blob);
        const a = document.createElement("a"); a.href = u; a.download = file; a.click();
        setTimeout(() => URL.revokeObjectURL(u), 2000);
      }
    } catch (x) { notify(x.message || "Couldn't make the file.", "error"); }
    finally { setBusy(""); }
  };
  const closePdf = () => { if (pdf) URL.revokeObjectURL(pdf.url); setPdf(null); };
  const savePdf = () => { const a = document.createElement("a"); a.href = pdf.url; a.download = pdf.name; a.click(); };
  const cls = `btn btn-sm${small ? " ln-print-sm" : ""}`;
  return (
    <span className="ln-print" onClick={(e) => e.stopPropagation()}>
      <button type="button" className={cls} disabled={!!busy} onClick={(e) => go("pdf", e)} title="Print / PDF">{busy === "pdf" ? "…" : small ? "PDF" : "Print / PDF"}</button>
      <button type="button" className={cls} disabled={!!busy} onClick={(e) => go("xlsx", e)} title="Excel">{busy === "xlsx" ? "…" : "Excel"}</button>
      {pdf && (
        <Modal title={pdf.name} onClose={closePdf} size="xxlg"
          footer={<><button className="btn" onClick={closePdf}>Close</button><button className="btn btn-primary" onClick={savePdf}>Download PDF</button></>}>
          <iframe src={pdf.url} title={pdf.name} style={{ width: "100%", height: "calc(100vh - 220px)", minHeight: 420, border: 0 }} />
        </Modal>
      )}
    </span>
  );
}
const listQs = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== "" && v !== null && v !== undefined)).toString();

/** loan status pill — same colors as the status filter */
const LoanStatus = ({ status }) => <span className={`ln-lst is-${status}`}>{String(status || "").replace(/^\w/, (c) => c.toUpperCase())}</span>;

function LoanApply({ lk, onClose, onDone, onFail }) {
  const settings = lk.settings.filter((s) => s.applies_to === "loan" && s.is_active);
  const def = settings.find((s) => s.is_default) || settings[0];
  const [f, set, setF] = useForm({
    member_id: "", lending_setting_id: def ? String(def.id) : "", principal: "", term_months: 6,
    interest_type: def?.interest_type || "flat", interest_rate: def?.interest_rate ?? 0.025, fixed_interest: def?.fixed_interest ?? 0,
    penalty_rate_per_day: def?.penalty_rate_per_day ?? EXCEL_PENALTY,
    due_frequency: (def?.interest_type || "flat") === "flat" ? "semi_monthly" : "monthly",
    deduction_mode: "payroll", date_released: todayPH(), purpose: "", co_maker: "", collection_method: "Salary Deduction",
  });
  const flat = f.interest_type === "flat";
  const [preview, setPreview] = useState(null);
  const [previewErr, setPreviewErr] = useState("");
  const member = lk.members.find((m) => m.key === f.member_id);
  const pick = (id) => {
    const s = settings.find((x) => String(x.id) === id);
    setF((p) => ({
      ...p, lending_setting_id: id, ...(s && {
        interest_type: s.interest_type, interest_rate: s.interest_rate, fixed_interest: s.fixed_interest, penalty_rate_per_day: s.penalty_rate_per_day,
        // weekly is flat per week only: another interest type goes back to monthly
        due_frequency: s.interest_type === "flat" ? (p.due_frequency || "semi_monthly") : p.due_frequency === "weekly" ? "monthly" : p.due_frequency
      })
    }));
  };
  const body = {
    ...f, ...who(f.member_id), lending_setting_id: f.lending_setting_id ? Number(f.lending_setting_id) : null, term_months: Number(f.term_months), principal: Number(f.principal),
    deduction_mode: f.collection_method === "Salary Deduction" ? "payroll" : "manual"
  };

  useEffect(() => {
    if (!(Number(f.principal) > 0) || !(Number(f.term_months) > 0)) { setPreview(null); setPreviewErr(""); return undefined; }
    // show why when the server can't compute the dues (it used to fail silently → empty panel)
    const id = setTimeout(() => api.post("/lending/loans/preview", body)
      .then((r) => { setPreview(r); setPreviewErr(""); })
      .catch((e) => { setPreview(null); setPreviewErr(e.message || "Couldn't compute the dues."); }), 300);
    return () => clearTimeout(id);
  }, [f.principal, f.term_months, f.interest_type, f.interest_rate, f.fixed_interest, f.due_frequency, f.date_released]); // eslint-disable-line react-hooks/exhaustive-deps

  // rates are kept as decimals (0.02); the form shows them as % (2)
  const asPct = (v) => (v === "" || v === null || v === undefined ? "" : String(Number((Number(v) * 100).toFixed(4))));
  const fromPct = (k) => (e) => set(k, e.target.value === "" ? "" : Number(e.target.value) / 100);
  const outside = member && member.member_type !== "employee";

  return (
    <Modal title="New loan" onClose={onClose} size="lg"
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={!f.member_id || !preview}
        onClick={() => api.post("/lending/loans", body).then((r) => onDone(r.message)).catch(onFail)}>Apply</button></>}>
      <div className="ln-apply">
        <div className="ln-form">
          <div className="ln-row is-2">
            <Field label="Borrower"><MemberSelect members={lk.members} value={f.member_id} onChange={(v) => set("member_id", v)} /></Field>
            <Field label="Loan type">
              <select className="input" value={f.lending_setting_id} onChange={(e) => pick(e.target.value)}>
                <option value="">Custom</option>
                {settings.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </Field>
          </div>

          <fieldset className="ln-group">
            <legend>Amount</legend>
            <div className="ln-row is-3">
              <Field label="Principal"><input type="number" min="1" className="input" value={f.principal} onChange={set("principal")} placeholder="0.00" autoFocus /></Field>
              <Field label={flat ? (f.due_frequency === "weekly" ? "Installments (weeks)" : "Terms (number of dues)") : "Term (months)"}><input type="number" min="1" className="input" value={f.term_months} onChange={set("term_months")} /></Field>
              <Field label="Release date"><input type="date" className="input" value={f.date_released} onChange={set("date_released")} /></Field>
            </div>
          </fieldset>

          <fieldset className="ln-group">
            <legend>Interest & penalty</legend>
            <div className="ln-row is-3">
              <Field label="Interest">
                <select className="input" value={f.interest_type} onChange={(e) => setF((p) => ({ ...p, interest_type: e.target.value, ...(p.due_frequency === "weekly" && ["per_month", "per_day"].includes(e.target.value) ? { due_frequency: "monthly" } : {}) }))}>
                  <option value="flat">Flat · rate per due</option>
                  <option value="per_month">Per month</option><option value="per_day">Per day</option><option value="fixed">Fixed amount</option>
                </select>
              </Field>
              {f.interest_type === "fixed"
                ? <Field label="Fixed interest"><input type="number" min="0" step="0.01" className="input" value={f.fixed_interest} onChange={set("fixed_interest")} /></Field>
                : <Field label={`Rate (% ${flat ? (f.due_frequency === "weekly" ? "per week" : "per due") : f.interest_type === "per_day" ? "per day" : "per month"})`}><input type="number" step="0.01" min="0" className="input" value={asPct(f.interest_rate)} onChange={fromPct("interest_rate")} /></Field>}
              <Field label="Penalty (% per day)" hint="on the overdue amount"><input type="number" step="0.01" min="0" className="input" value={asPct(f.penalty_rate_per_day)} onChange={fromPct("penalty_rate_per_day")} /></Field>
            </div>
          </fieldset>

          <fieldset className="ln-group">
            <legend>Payment</legend>
            <div className="ln-row is-2">
              <Field label="Dues">
                {/* Weekly = flat: rate per week on the original amount, term = number of weekly installments (like LN-0147) */}
                <select className="input" value={f.due_frequency} onChange={(e) => setF((p) => ({ ...p, due_frequency: e.target.value, ...(e.target.value === "weekly" && p.interest_type !== "fixed" ? { interest_type: "flat" } : {}) }))}>
                  <option value="semi_monthly">Twice a month (15th / end)</option><option value="monthly">Monthly</option>
                  <option value="weekly">Weekly</option>
                </select>
              </Field>
              <Field label="Pay by" hint={outside ? "Outside members pay manually" : "follows Collection below"}>
                <input className="input" value={outside || f.collection_method !== "Salary Deduction" ? "Manual payment" : "Payroll deduction"} disabled />
              </Field>
            </div>
          </fieldset>

          <div className="ln-row is-3">
            <Field label="Purpose"><input className="input" value={f.purpose} onChange={set("purpose")} placeholder="e.g. Tuition, house repair" /></Field>
            <Field label="Co-maker"><input className="input" value={f.co_maker} onChange={set("co_maker")} /></Field>
            <Field label="Collection">
              <select className="input" value={f.collection_method} onChange={set("collection_method")}>
                <option>Salary Deduction</option><option>OTC</option><option>Fund Transfer</option>
              </select>
            </Field>
          </div>
        </div>

        {/* summary + schedule */}
        <aside className="ln-side">
          {!preview ? (
            <div className="ln-empty">{previewErr ? <span style={{ color: "#b91c1c" }}>{previewErr}</span> : "Enter the principal and term to see the dues."}</div>
          ) : (
            <>
              <div className="ln-due">
                <small>Per due · {preview.dues} dues</small>
                <b>{n2(preview.amount_per_due)}</b>
                <span>{fmtDate(preview.first_due_date)} – {fmtDate(preview.maturity_date)}</span>
              </div>
              <div className="ln-sum">
                <div><span>Principal</span><b>{n2(f.principal)}</b></div>
                <div><span>Interest</span><b>{n2(preview.interest)}</b></div>
                <div className="is-total"><span>Total payable</span><b>{n2(preview.total_payable)}</b></div>
              </div>
              <div className="ln-sched">
                <div className="ln-sched-head"><span>#</span><span>Due date</span><span>Amount</span></div>
                <div className="ln-sched-body">
                  {preview.schedule.map((r) => (
                    <div key={r.due_no}><span>{r.due_no}</span><span>{fmtDate(r.due_date)}</span><b>{n2(r.amount_due)}</b></div>
                  ))}
                </div>
              </div>
            </>
          )}
        </aside>
      </div>
    </Modal>
  );
}

function Schedule({ rows, onPay }) {
  return (
    <DataTable rows={rows} rowKey="due_no" totals={["principal_due", "interest_due", "amount_due", "amount_paid"]} cols={[
      { key: "due_no", label: "#", cls: "c" },
      { key: "due_date", label: "Due date", render: (s) => fmtDate(s.due_date) },
      { key: "principal_due", label: "Principal", cls: "n", money: true },
      { key: "interest_due", label: "Interest", cls: "n", money: true },
      { key: "amount_due", label: "Amount due", cls: "n", money: true },
      ...(rows[0] && "amount_paid" in rows[0] ? [
        { key: "penalty", label: "Penalty", cls: "n", money: true },
        { key: "amount_paid", label: "Paid", cls: "n", money: true },
        { key: "status", label: "Status", render: (s) => <Badge status={s.status} /> },
      ] : []),
      // per due: Pay (released loan · due not fully paid)
      ...(onPay ? [{
        key: "pay", label: "", cls: "n", render: (s) => (s.status !== "paid"
          ? <button type="button" className="btn btn-sm btn-primary" onClick={(e) => { e.stopPropagation(); onPay(s); }}>Pay</button> : null)
      }] : []),
    ]} />
  );
}

/* pay ONE due: amount (default = what is left of it + its penalty), date, OR #, remarks → only this due is paid */
function PayDue({ due, onClose, onSave, busy }) {
  const left = Math.max(0, Math.round((Number(due.amount_due) - Number(due.amount_paid || 0)) * 100) / 100);
  const pen = Math.max(0, Math.round((Number(due.penalty || 0) - Number(due.penalty_paid || 0)) * 100) / 100);
  const owed = Math.round((left + pen) * 100) / 100;
  const [f, setF] = useState({ amount: String(owed), date: todayPH(), or_number: "", remarks: "" });
  const amt = Number(f.amount);
  const ok = amt > 0 && amt <= owed + 0.004;
  return (
    <Modal title={`Pay due #${due.due_no} · ${fmtDate(due.due_date)}`} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" disabled={busy || !ok} onClick={() => onSave({ ...f, amount: amt, schedule_id: due.id })}>{busy ? "Saving…" : "Save payment"}</button></>}>
      <div className="ln-co-sum">
        <div><small>Amount due</small><b>{n2(due.amount_due)}</b></div>
        <div><small>Already paid</small><b>{n2(due.amount_paid || 0)}</b></div>
        {pen > 0 && <div><small>Penalty</small><b>{n2(pen)}</b></div>}
        <div className="is-blue"><small>Left to pay</small><b>{n2(owed)}</b></div>
      </div>
      <div className="hr-form">
        <Field label="Amount" hint={amt > owed + 0.004 ? `More than what is left (${n2(owed)})` : amt > 0 && amt < owed ? `Partial · ${n2(owed - amt)} still owed on this due` : ""}>
          <input type="number" min="0.01" step="0.01" className="input" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} />
        </Field>
        <Field label="Date"><input type="date" className="input" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
        <Field label="OR #"><input className="input" value={f.or_number} maxLength={50} onChange={(e) => setF({ ...f, or_number: e.target.value })} /></Field>
        <Field label="Remarks" wide><input className="input" value={f.remarks} maxLength={255} onChange={(e) => setF({ ...f, remarks: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}

function LoanView({ id, notify, onClose, onChanged, embedded = false }) {
  const [loan, setLoan] = useState(null);
  const [pay, setPay] = useState({ amount: "", date: todayPH(), or_number: "", remarks: "" });
  const [releaseDate, setReleaseDate] = useState(todayPH());
  const [remarks, setRemarks] = useState("");
  const [busy, setBusy] = useState(false);
  const [list, setList] = useState("schedule");
  const [editPay, setEditPay] = useState(null);   // payment being edited (wrong date / OR # / remarks)
  const [payDue, setPayDue] = useState(null);     // the due being paid (per record)
  const [delPay, setDelPay] = useState(null);     // payment to delete (type DELETE)
  // Print / PDF: made on the server (GET /print/loan/{id}), shown here like the Purchase Order print
  const [pdf, setPdf] = useState(null);          // { url, name }
  const [printing, setPrinting] = useState(false);
  const openPdf = async () => {
    setPrinting(true);
    try {
      const blob = await apiBlob(`/print/loan/${id}`);
      setPdf({ url: URL.createObjectURL(new Blob([blob], { type: "application/pdf" })), name: `LOAN-${loan?.reference_no || id}.pdf` });
    } catch (e) { notify(e.message || "Couldn't make the PDF.", "error"); }
    finally { setPrinting(false); }
  };
  const closePdf = () => { if (pdf) URL.revokeObjectURL(pdf.url); setPdf(null); };
  const savePdf = () => { const a = document.createElement("a"); a.href = pdf.url; a.download = pdf.name; a.click(); };
  const load = useCallback(() => { api.get(`/lending/loans/${id}`).then(setLoan).catch(() => setLoan(false)); }, [id]);
  useEffect(() => { load(); }, [load]);
  const run = (p) => { setBusy(true); return p.then((r) => { notify(r.message); load(); onChanged(); return r; }).catch(fail(notify)).finally(() => setBusy(false)); };
  const decide = (action) => run(api.put(`/lending/loans/${id}/${action}`, { remarks }));

  const total = Number(loan?.total_payable) || 0;
  const paid = Number(loan?.total_paid) || 0;
  const dues = loan?.schedules || [];
  // Interest card = the Interest column of the schedule (same as its Total row, the dashboard and the Excel)
  //   no schedule yet (pending / approved) → payable − principal
  const interest = dues.length
    ? Math.round(dues.reduce((t, d) => t + Number(d.interest_due || 0), 0) * 100) / 100
    : Math.max(0, total - (Number(loan?.principal) || 0));
  const nextDue = dues.find((d) => d.status !== "paid");

  // a plain function (not a component): the loan screen isn't rebuilt on every key typed
  const wrap = (children) => (embedded ? (
    <div className="ln-embed">
      <div className="ln-embed-bar">
        <b>{loan ? `Loan ${loan.reference_no}` : "Loan"}</b>
        {/* Print / PDF + Excel of the loan */}
        {loan && <PrintButtons notify={notify} name={`LOAN-${loan.reference_no}`} url={`/print/loan/${id}`} />}
      </div>
      {children}
    </div>
  ) : (
    <Modal title={loan ? `Loan ${loan.reference_no}` : "Loan"} onClose={onClose} size="lg"
      footer={<>
        {loan && <PrintButtons notify={notify} name={`LOAN-${loan.reference_no}`} url={`/print/loan/${id}`} />}
        <button className="btn" onClick={onClose}>Close</button>
      </>}>{children}</Modal>
  ));
  return wrap(
    <>
      {loan === null && <p className="hr-muted">Loading…</p>}
      {loan === false && <p className="hr-muted">Couldn't load this loan.</p>}
      {loan && (
        <div className="ln-view">
          {/* who + balance */}
          <section className="ln-hero">
            <div className="ln-hero-who">
              <small>Borrower</small>
              <b>{loan.member?.name || "—"}</b>
              <div className="ln-hero-tags">
                <LoanStatus status={loan.status} />
                <span>{loan.deduction_mode === "payroll" ? "Payroll deduction" : "Manual payment"}</span>
                {loan.member?.code && <span>{loan.member.code}</span>}
                {loan.collection_method && <span>{loan.collection_method}</span>}
                {loan.co_maker && <span>Co-maker: {loan.co_maker}</span>}
                {loan.purpose && <span>{loan.purpose}</span>}
              </div>
            </div>
            <div className="ln-hero-bal">
              <small>Balance</small>
              <b>{n2(loan.balance)}</b>
              <progress className="ln-bar" max={total || 1} value={paid} />
              <span>{n2(paid)} paid of {n2(total)}</span>
            </div>
          </section>

          {/* the numbers */}
          <div className="ln-tiles">
            <div><small>Principal</small><b>{n2(loan.principal)}</b></div>
            <div><small>Interest</small><b>{n2(interest)}</b><span>{rateText(loan)}</span></div>
            <div><small>Term</small><b>{loan.interest_type === "flat" ? `${loan.dues || loan.term_months} dues` : loan.term_months ? `${loan.term_months} mo.` : "—"}</b><span>{FREQ_LABEL[loan.due_frequency] || loan.due_frequency}</span></div>
            <div><small>{nextDue ? "Next due" : "Released"}</small><b>{nextDue ? n2(nextDue.amount_due) : loan.date_released ? fmtDate(loan.date_released) : "Not yet"}</b><span>{nextDue ? fmtDate(nextDue.due_date) : ""}</span></div>
          </div>

          {/* what to do now */}
          {loan.status === "pending" && (
            <section className="ln-act">
              <header><b>Waiting for approval</b><span>Approve to release the money later, or reject it.</span></header>
              <div className="ln-act-row">
                <Field label="Remarks"><input className="input" value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="Optional" /></Field>
                <div className="ln-act-btns">
                  <button type="button" className="btn ln-danger" onClick={() => decide("cancel")} disabled={busy}>Cancel loan</button>
                  <button type="button" className="btn" onClick={() => decide("reject")} disabled={busy}>Reject</button>
                  <button type="button" className="btn btn-primary" onClick={() => decide("approve")} disabled={busy}>Approve</button>
                </div>
              </div>
            </section>
          )}
          {loan.status === "approved" && (
            <section className="ln-act">
              <header><b>Approved · ready to release</b><span>The due dates are counted from the release date.</span></header>
              <div className="ln-act-row">
                <Field label="Release date"><input type="date" className="input" value={releaseDate} onChange={(e) => setReleaseDate(e.target.value)} /></Field>
                <div className="ln-act-btns">
                  <button type="button" className="btn ln-danger" onClick={() => decide("cancel")} disabled={busy}>Cancel loan</button>
                  <button type="button" className="btn btn-primary" onClick={() => run(api.post(`/lending/loans/${id}/release`, { date: releaseDate }))} disabled={busy}>Release money</button>
                </div>
              </div>
            </section>
          )}
          {/* Record a payment (one amount for the oldest dues) — hidden: payments are now made PER DUE with "Pay" on each row of the schedule
          {loan.status === "released" && (
            <section className="ln-act">
              <header><b>Record a payment</b><span>{loan.deduction_mode === "payroll" ? "Dues are also deducted in payroll automatically." : "Paid over the counter."}</span></header>
              <div className="ln-act-row is-pay">
                <Field label="Amount"><input type="number" min="0.01" step="0.01" className="input" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} placeholder={nextDue ? n2(nextDue.amount_due) : "0.00"} /></Field>
                <Field label="Date"><input type="date" className="input" value={pay.date} onChange={(e) => setPay({ ...pay, date: e.target.value })} /></Field>
                <Field label="OR #"><input className="input" value={pay.or_number} onChange={(e) => setPay({ ...pay, or_number: e.target.value })} /></Field>
                <div className="ln-act-btns">
                  <button type="button" className="btn btn-primary" disabled={busy || !(Number(pay.amount) > 0)}
                    onClick={() => run(api.post(`/lending/loans/${id}/payments`, { ...pay, amount: Number(pay.amount) })).then((r) => { if (r) { setPay({ ...pay, amount: "", or_number: "", remarks: "" }); setList("payments"); } })}>
                    Save payment
                  </button>
                </div>
              </div>
            </section>
          )}

          */}
          {loan.status === "released" && <p className="ln-pay-hint">To record a payment, click <b>Pay</b> on the due in the schedule.</p>}
          {/* schedule / payments */}
          <div className="ln-lists">
            <div className="ln-seg" role="tablist">
              <button type="button" className={list === "schedule" ? "is-on" : ""} onClick={() => setList("schedule")}>Schedule ({dues.length})</button>
              <button type="button" className={list === "payments" ? "is-on" : ""} onClick={() => setList("payments")}>Payments ({loan.payments?.length || 0})</button>
            </div>
            {list === "schedule" && (dues.length === 0
              ? <p className="ln-none">The schedule is made when the money is released.</p>
              : <Schedule rows={dues} onPay={loan.status === "released" ? setPayDue : null} />)}
            {list === "payments" && (!loan.payments?.length
              ? <p className="ln-none">No payment yet.</p>
              : (
                <DataTable rows={loan.payments} totals={["amount", "principal_paid", "interest_paid", "penalty_paid"]} cols={[
                  { key: "payment_date", label: "Date", render: (p) => fmtDate(p.payment_date) },
                  { key: "source", label: "From", render: (p) => <>{p.source === "payroll" ? "Payroll" : "Manual"}{p.payment_type && <span className="hr-sub">{p.payment_type}</span>}</> },
                  { key: "or_number", label: "AR / OR #", render: (p) => p.or_number || "—" },
                  { key: "amount", label: "Amount", cls: "n", money: true },
                  { key: "principal_paid", label: "Principal", cls: "n", money: true },
                  { key: "interest_paid", label: "Interest", cls: "n", money: true },
                  { key: "penalty_paid", label: "Penalty", cls: "n", money: true },
                  { key: "remarks", label: "Remarks", cls: "wrap" },
                  {
                    key: "act", label: "", cls: "n", render: (p) => (p.source === "payroll" ? <span className="hr-muted" title="Payroll deductions are changed in Payroll">—</span>
                      : <span className="ln-print">
                        <button type="button" className="btn btn-sm" onClick={() => setEditPay(p)}>Edit</button>
                        <button type="button" className="btn btn-sm ln-danger" onClick={() => setDelPay(p)}>Delete</button>
                      </span>)
                  },
                ]} />
              ))}
          </div>
        </div>
      )}
      {payDue && (
        <PayDue due={payDue} busy={busy} onClose={() => setPayDue(null)}
          onSave={(body) => run(api.post(`/lending/loans/${id}/payments`, body)).then((r) => { if (r) setPayDue(null); })} />
      )}
      {delPay && (
        <PaymentDelete row={delPay} busy={busy} onClose={() => setDelPay(null)}
          onDelete={() => run(api.del(`/lending/payments/${delPay.id}?confirm=DELETE`)).then((r) => { if (r) setDelPay(null); })} />
      )}
      {editPay && (
        <PaymentEdit row={editPay} onClose={() => setEditPay(null)}
          onSave={(body) => run(api.put(`/lending/payments/${editPay.id}`, body)).then((r) => { if (r) setEditPay(null); })} busy={busy} />
      )}
      {pdf && (
        <Modal title={`Loan · ${loan?.reference_no || id}`} onClose={closePdf} size="xxlg"
          footer={<><button className="btn" onClick={closePdf}>Close</button><button className="btn btn-primary" onClick={savePdf}>Download PDF</button></>}>
          <iframe src={pdf.url} title={pdf.name} style={{ width: "100%", height: "calc(100vh - 220px)", minHeight: 420, border: 0 }} />
        </Modal>
      )}
    </>
  );
}

/** delete a manual payment: type DELETE to confirm · its due gets the amount back */
function PaymentDelete({ row, onClose, onDelete, busy }) {
  const [text, setText] = useState("");
  const ok = text.trim() === "DELETE";
  return (
    <Modal title="Delete payment" onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary ln-danger-solid" disabled={!ok || busy} onClick={onDelete}>{busy ? "Deleting…" : "Delete payment"}</button></>}>
      <p>
        Delete the payment of <b>{n2(row.amount)}</b> on <b>{fmtDate(row.payment_date)}</b>{row.or_number ? <> · OR <b>{row.or_number}</b></> : null}?
        {" "}Its due goes back to unpaid / partial and the loan balance goes up by {n2(row.amount)}.
      </p>
      <Field label={<>Type <b>DELETE</b> to confirm</>} wide>
        <input className="input" value={text} autoFocus placeholder="DELETE" onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && ok && !busy) onDelete(); }} />
      </Field>
    </Modal>
  );
}

/** edit a recorded loan payment: date, OR # and remarks (the amount and its split stay the same) */
function PaymentEdit({ row, onClose, onSave, busy }) {
  const [f, setF] = useState({
    payment_date: String(row.payment_date || todayPH()).slice(0, 10), or_number: row.or_number || "", remarks: row.remarks || "",
  });
  return (
    <Modal title={`Edit payment · ${row.or_number || fmtDate(row.payment_date)}`} onClose={onClose}
      footer={<>
        <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="btn btn-primary" onClick={() => onSave(f)} disabled={busy || !f.payment_date}>{busy ? "Saving…" : "Save changes"}</button>
      </>}>
      <div className="hr-form">
        <Field label="Date"><input type="date" className="input" value={f.payment_date} onChange={(e) => setF({ ...f, payment_date: e.target.value })} autoFocus /></Field>
        <Field label="AR / OR #"><input className="input" value={f.or_number} onChange={(e) => setF({ ...f, or_number: e.target.value })} /></Field>
        <Field label="Remarks" wide><input className="input" value={f.remarks} onChange={(e) => setF({ ...f, remarks: e.target.value })} /></Field>
        <Field label="Amount" hint="The amount can't be changed here"><input className="input" value={n2(row.amount)} disabled /></Field>
      </div>
    </Modal>
  );
}

/* =====================================================================
   COLLECTION = the ACKNOWLEDGEMENT REPORT sheet: every loan payment
   NO · DATE · AR NO · LOAN NO. · NAME · PAYMENT # · PRINCIPAL · INTEREST · AMOUNT
   ===================================================================== */
function Collection({ notify, tick, refresh }) {
  const [from, setFrom] = useState(`${todayPH().slice(0, 4)}-01-01`);
  const [to, setTo] = useState(todayPH());
  const [q, setQ] = useState("");
  const [sort, setSort] = useState({ key: "date", dir: "asc" });
  const [open, setOpen] = useState(null);           // loan id → the loan screen
  const pg = useServerPage("/lending/collections", { from, to, q, sort: sort.key, dir: sort.dir }, tick);
  const head = (key, label, right) => <SortHead k={key} label={label} sort={sort} setSort={setSort} right={right} />;
  const t = pg.data?.totals;
  const offset = ((pg.pager.page || 1) - 1) * (pg.pager.perPage || pg.pager.per_page || 0);
  return (
    <section className="card hr-section">
      <SectionBar>
        <label className="ln-inline">From <input type="date" className="input" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="ln-inline">To <input type="date" className="input" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} /></label>
        <input className="input ln-search" type="search" placeholder="Search AR #, LN #, name…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search collection" />
        <PrintButtons notify={notify} name={`COLLECTION-${from || "start"}-${to || "today"}`} url={`/print/lending-collection?${listQs({ from, to, q: q.trim(), sort: sort.key, dir: sort.dir })}`} />
      </SectionBar>
      {pg.data?.error && <div className="alert-error" role="alert">Collection didn't load: {pg.data.error}</div>}
      <DataTable loading={pg.loading} rows={pg.rows} empty={pg.data?.error ? "—" : "No payment in this period."} onRow={(r) => setOpen(r.loan_id)}
        cols={[
          { key: "no", label: "No", cls: "c", render: (r) => offset + pg.rows.indexOf(r) + 1 },
          { key: "date", label: head("date", "Date"), render: (r) => fmtDate(r.date) },
          { key: "ar_no", label: head("ar_no", "AR No"), render: (r) => r.ar_no || "—" },
          { key: "loan_no", label: head("loan_no", "Loan No."), render: (r) => <b>{r.loan_no}</b> },
          { key: "name", label: head("name", "Name") },
          { key: "payment_no", label: head("payment_no", "Payment #"), cls: "c", render: (r) => r.payment_no ?? "—" },
          { key: "principal", label: head("principal", "Principal", true), cls: "n", money: true },
          { key: "interest", label: head("interest", "Interest", true), cls: "n", money: true },
          // { key: "penalty", label: head("penalty", "Penalty", true), cls: "n", render: (r) => (Number(r.penalty) ? n2(r.penalty) : "—") },   (no penalty income)
          { key: "amount", label: head("amount", "Amount", true), cls: "n", render: (r) => <b>{n2(r.amount)}</b> },
        ]} />
      {t && <AllTotals count={t.payments} label="payment(s)" items={[["Principal", t.principal], ["Interest", t.interest], /* ["Penalty", t.penalty], */["Amount", t.amount]]} />}
      <Pager {...pg.pager} label="payment(s)" />
      {open && <LoanView id={open} notify={notify} onClose={() => setOpen(null)} onChanged={refresh} />}
    </section>
  );
}

/* =====================================================================
   REPORTS: Income Statement · Journal · Ledger (from the lending records, cash basis)
   ===================================================================== */
function LendingReports({ notify, tick }) {
  const [report, setReport] = useState("income");
  const [from, setFrom] = useState(`${todayPH().slice(0, 4)}-01-01`);
  const [to, setTo] = useState(todayPH());
  const [q, setQ] = useState("");
  const [account, setAccount] = useState("1000");
  const [res, setRes] = useState(null);             // { key, d } · the answer is used only for the report it was asked for
  const [err, setErr] = useState("");
  const path = { income: "income-statement", journal: "journal", ledger: "ledger" }[report];
  const params = listQs({ from, to, ...(report === "journal" && { q: q.trim() }), ...(report === "ledger" && { account }) });
  const key = `${path}?${params}`;
  // switching report: the old answer (another shape) is never drawn with the new report
  const data = res && res.key === key ? res.d : null;
  useEffect(() => {
    setErr("");
    if (!from || !to) return undefined;
    let live = true;
    const t = setTimeout(() => api.get(`/lending/reports/${key}`).then((d) => { if (live) setRes({ key, d }); })
      .catch((e) => { if (live) setErr(e.message || "Couldn't load the report."); }), report === "journal" && q ? 300 : 0);
    return () => { live = false; clearTimeout(t); };
  }, [key, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const openLedger = (acc) => { setAccount(acc); setReport("ledger"); };
  const period = `${fmtDate(from)} – ${fmtDate(to)}`;
  return (
    <section className="card hr-section">
      <SectionBar>
        <Chips label="Report" value={report} onChange={setReport} options={[["income", "Income Statement"], ["journal", "Journal"], ["ledger", "Ledger"]]} />
        <label className="ln-inline">From <input type="date" className="input" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} /></label>
        <label className="ln-inline">To <input type="date" className="input" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} /></label>
        {report === "journal" && <input className="input ln-search" type="search" placeholder="Search ref #, name, type…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search journal" />}
        {report === "ledger" && (
          <label className="ln-inline">Account
            <select className="input" value={account} onChange={(e) => setAccount(e.target.value)}>
              {(data?.accounts || LEDGER_ACCOUNTS).map((a) => <option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}
            </select>
          </label>
        )}
        <PrintButtons notify={notify} name={`${path.toUpperCase()}-${from}-${to}`} url={`/print/lending-report/${path}?${params}`} />
      </SectionBar>
      {err && <div className="alert-error" role="alert">{err}</div>}
      {!data && !err && <p className="hr-muted ln-rep-load">Loading…</p>}

      {data && report === "income" && (
        <div className="ln-is">
          <h4>Income Statement</h4>
          <p className="hr-muted">{period} · cash basis (interest and penalties when paid · investors' profit share when credited)</p>
          <div className="ln-is-sec">Income</div>
          {(data.income || []).map((l) => <button type="button" key={l.account} className="ln-is-line" onClick={() => openLedger(l.account)} title="Open the ledger"><span>{l.account} · {l.name}</span><b>{n2(l.amount)}</b></button>)}
          <div className="ln-is-line is-sub"><span>Total income</span><b>{n2(data.total_income)}</b></div>
          <div className="ln-is-sec">Expenses</div>
          {(data.expenses || []).map((l) => <button type="button" key={l.account} className="ln-is-line" onClick={() => openLedger(l.account)} title="Open the ledger"><span>{l.account} · {l.name}</span><b>{n2(l.amount)}</b></button>)}
          <div className="ln-is-line is-sub"><span>Total expenses</span><b>{n2(data.total_expenses)}</b></div>
          <div className={`ln-is-line is-net${data.net_income < 0 ? " is-neg" : ""}`}><span>Net income</span><b>{n2(data.net_income)}</b></div>
        </div>
      )}

      {data && report === "journal" && (
        <>
          <div className="ln-rep-table">
            <table className="table">
              <thead><tr><th>Date</th><th>Ref #</th><th>Type</th><th>Description</th><th>Acct</th><th>Account</th><th className="n">Debit</th><th className="n">Credit</th></tr></thead>
              <tbody>
                {data.rows.map((r, i) => (
                  <tr key={i} className={r.first ? "is-first" : "is-cont"}>
                    <td>{r.first ? fmtDate(r.date) : ""}</td><td>{r.first ? <b>{r.ref}</b> : ""}</td><td>{r.first ? r.type : ""}</td>
                    <td className="wrap">{r.description}</td><td>{r.account}</td>
                    <td className={r.credit > 0 ? "ln-cr" : ""}>{r.account_name}</td>
                    <td className="n">{r.debit ? n2(r.debit) : ""}</td><td className="n">{r.credit ? n2(r.credit) : ""}</td>
                  </tr>
                ))}
                {data.rows.length === 0 && <tr><td colSpan={8} className="c hr-muted">No entry in this period.</td></tr>}
              </tbody>
              <tfoot><tr><td colSpan={6}><b>Total · {new Set(data.rows.map((r) => r.entry)).size} entr(ies)</b></td><td className="n"><b>{n2(data.total_debit)}</b></td><td className="n"><b>{n2(data.total_credit)}</b></td></tr></tfoot>
            </table>
          </div>
        </>
      )}

      {data && report === "ledger" && (
        <>
          <div className="ln-co-sum">
            <div><small>Opening balance · {fmtDate(from)}</small><b>{n2(data.opening)}</b></div>
            <div><small>Debits</small><b>{n2(data.total_debit)}</b></div>
            <div><small>Credits</small><b>{n2(data.total_credit)}</b></div>
            <div className="is-blue"><small>Closing balance · {fmtDate(to)}</small><b>{n2(data.closing)}</b></div>
          </div>
          <div className="ln-rep-table">
            <table className="table">
              <thead><tr><th>Date</th><th>Ref #</th><th>Type</th><th>Description</th><th className="n">Debit</th><th className="n">Credit</th><th className="n">Balance</th></tr></thead>
              <tbody>
                <tr className="is-open"><td>{fmtDate(from)}</td><td /><td /><td><b>Opening balance</b></td><td /><td /><td className="n"><b>{n2(data.opening)}</b></td></tr>
                {data.rows.map((r, i) => (
                  <tr key={i}><td>{fmtDate(r.date)}</td><td><b>{r.ref}</b></td><td>{r.type}</td><td className="wrap">{r.description}</td>
                    <td className="n">{r.debit ? n2(r.debit) : ""}</td><td className="n">{r.credit ? n2(r.credit) : ""}</td><td className="n">{n2(r.balance)}</td></tr>
                ))}
              </tbody>
              <tfoot><tr><td colSpan={4}><b>{data.account} · {data.account_name} · {data.rows.length} line(s)</b></td><td className="n"><b>{n2(data.total_debit)}</b></td><td className="n"><b>{n2(data.total_credit)}</b></td><td className="n"><b>{n2(data.closing)}</b></td></tr></tfoot>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
const LEDGER_ACCOUNTS = [
  { code: "1000", name: "Cash" }, { code: "1100", name: "Loans Receivable" }, { code: "2100", name: "Interest Payable to Investors" },
  { code: "3000", name: "Investors' Capital" }, { code: "4000", name: "Interest Income" }, // { code: "4100", name: "Penalty Income" }, (no penalty income)

  { code: "5000", name: "Investors' Interest Share" },
];

/* =====================================================================
   MEMBERS + SETTINGS
   ===================================================================== */
function Members({ notify, lk, refresh }) {
  const [modal, setModal] = useState(null);
  const [show, setShow] = useState("all");
  const [q, setQ] = useState("");
  const rows = useMemo(() => {
    const term = q.trim().toLowerCase();
    return lk.members
      .filter((m) => (show === "members" ? m.is_member : show === "employees" ? m.member_type === "employee" : show === "outside" ? m.member_type === "outside" : true))
      .filter((m) => !term || [m.name, m.code, m.contact_no, m.email].some((v) => String(v || "").toLowerCase().includes(term)));
  }, [lk.members, show, q]);
  const paged = usePaged(rows, `${show}|${q}`);
  const count = useMemo(() => ({
    all: lk.members.length,
    members: lk.members.filter((m) => m.is_member).length,
    employees: lk.members.filter((m) => m.member_type === "employee").length,
    outside: lk.members.filter((m) => m.member_type === "outside").length,
  }), [lk.members]);
  return (
    <section className="card hr-section">
      <SectionBar>
        <Chips label="Show" value={show} onChange={setShow} options={[
          ["all", "All", count.all], ["members", "Members", count.members], ["employees", "Employees", count.employees], ["outside", "Outside", count.outside],
        ]} />
        <input className="input ln-search" type="search" placeholder="Search name…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search" />
        <button type="button" className="btn btn-primary btn-sm" onClick={() => setModal({ member_type: "outside" })}>New outside member</button>
      </SectionBar>
      <DataTable rows={paged.pageRows} rowKey="key" onRow={(m) => setModal(m)} empty="No employee or member found." cols={[
        { key: "name", label: "Name", render: (m) => <><b>{m.name}</b><span className="hr-sub">{m.code ? `${m.code} · ` : ""}{m.member_type === "employee" ? "Employee" : "Outside"}</span></> },
        { key: "is_member", label: "Member", render: (m) => (m.is_member ? <Badge status="active" /> : <span className="hr-muted">Not yet</span>) },
        { key: "contact_no", label: "Contact", render: (m) => <>{m.contact_no || "—"}<span className="hr-sub">{m.email}</span></> },
        { key: "bank", label: "Bank", render: (m) => (m.bank_name ? `${m.bank_name} ${m.account_no || ""}` : "—") },
        { key: "invested", label: "Invested", cls: "n", money: true },
        { key: "loan_balance", label: "Loan balance", cls: "n", money: true },
        { key: "is_active", label: "", render: (m) => (!m.is_active ? <Badge status="inactive" /> : null) },
      ]} />
      <Pager {...paged} label="name(s)" />
      {modal && <MemberModal row={modal} onClose={() => setModal(null)}
        onDone={(msg) => { notify(msg); setModal(null); refresh(); }} onFail={fail(notify)} />}
    </section>
  );
}

function MemberModal({ row, onClose, onDone, onFail }) {
  const [f, set] = useForm({
    member_type: row?.member_type || "employee", employee_id: row?.employee_id ? String(row.employee_id) : "", name: row?.name || "", code: row?.code || "",
    contact_no: row?.contact_no || "", email: row?.email || "", address: row?.address || "", bank_name: row?.bank_name || "",
    account_no: row?.account_no || "", is_active: row?.is_active ?? true,
  });
  const save = () => {
    const body = { ...f, employee_id: f.employee_id ? Number(f.employee_id) : null, code: f.code || null };
    (row?.id ? api.put(`/lending/members/${row.id}`, body) : api.post("/lending/members", body)).then((r) => onDone(r.message)).catch(onFail);
  };
  return (
    <Modal title={row?.id ? `Member · ${row.name}` : row?.name ? `Make ${row.name} a member` : "New member"} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" onClick={save} disabled={f.member_type === "employee" ? !f.employee_id : !f.name}>Save</button></>}>
      <div className="hr-form">
        <Field label="Member">
          <select className="input" value={f.member_type} onChange={set("member_type")}>
            <option value="employee">Employee</option><option value="outside">Outside person</option>
          </select>
        </Field>
        {f.member_type === "employee"
          ? (row?.employee_id
            ? <Field label="Employee" wide><input className="input" value={row.name} disabled /></Field>
            : <div className="hr-field is-wide"><span className="field-label">Employee</span><EmployeeSelect value={f.employee_id} onChange={(v) => set("employee_id", v)} /></div>)
          : <Field label="Name" wide><input className="input" value={f.name} onChange={set("name")} /></Field>}
        <Field label="Borrower ID" hint="e.g. B0064"><input className="input" value={f.code} maxLength={10} onChange={set("code")} /></Field>
        <Field label="Contact no."><input className="input" value={f.contact_no} onChange={set("contact_no")} /></Field>
        <Field label="Email"><input type="email" className="input" value={f.email} onChange={set("email")} /></Field>
        <Field label="Address" wide><input className="input" value={f.address} onChange={set("address")} /></Field>
        <Field label="Bank (for cash-outs)"><input className="input" value={f.bank_name} onChange={set("bank_name")} /></Field>
        <Field label="Account no."><input className="input" value={f.account_no} onChange={set("account_no")} /></Field>
        <label className="hr-check"><input type="checkbox" checked={f.is_active} onChange={set("is_active")} /> Active</label>
      </div>
    </Modal>
  );
}

function Settings({ notify, lk, refresh }) {
  const [modal, setModal] = useState(null);
  const [retainPct, setRetainPct] = useState("");
  useEffect(() => { api.get("/lending/config").then((c) => setRetainPct(String(c.retain_interest_pct ?? 30))).catch(() => setRetainPct("30")); }, []);
  const savePct = () => api.put("/lending/config", { retain_interest_pct: Number(retainPct) }).then((r) => notify(r.message)).catch(fail(notify));
  return (
    <section className="card hr-section">
      <SectionBar>
        <label className="ln-inline">Cash-out · retain interest
          <input type="number" min="0" max="100" step="1" className="input ln-num" value={retainPct} onChange={(e) => setRetainPct(e.target.value)} />%
        </label>
        <button type="button" className="btn btn-sm" onClick={savePct} disabled={retainPct === "" || Number(retainPct) < 0 || Number(retainPct) > 100}>Save</button>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => setModal({})}>New setting</button>
      </SectionBar>
      <DataTable rows={lk.settings} onRow={(s) => setModal(s)} cols={[
        { key: "name", label: "Name", render: (s) => <><b>{s.name}</b> {s.is_default && <Badge status="default" />}</> },
        { key: "applies_to", label: "For" },
        { key: "rate", label: "Interest", render: rateText },
        { key: "amount", label: "Amount", render: (s) => `${n2(s.min_amount)} – ${s.max_amount ? n2(s.max_amount) : "no limit"}` },
        { key: "max_term_months", label: "Max term", render: (s) => (s.max_term_months ? `${s.max_term_months} ${s.interest_type === "flat" ? "dues" : "mo"}` : "—") },
        { key: "penalty", label: "Penalty / day", render: (s) => (Number(s.penalty_rate_per_day) ? pct(s.penalty_rate_per_day, 3) : "—") },
        { key: "lock_in_days", label: "Lock-in", render: (s) => (s.lock_in_days ? `${s.lock_in_days} days` : "—") },
        { key: "is_active", label: "", render: (s) => (!s.is_active ? <Badge status="cancelled" /> : null) },
      ]} />
      {modal && <SettingModal row={modal.id ? modal : null} onClose={() => setModal(null)} onDone={(msg) => { notify(msg); setModal(null); refresh(); }} onFail={fail(notify)} />}
    </section>
  );
}

function SettingModal({ row, onClose, onDone, onFail }) {
  const [f, set] = useForm({
    name: row?.name || "", applies_to: row?.applies_to || "loan", interest_type: row?.interest_type || "per_month",
    interest_rate: row?.interest_rate ?? 0.02, fixed_interest: row?.fixed_interest ?? 0, min_amount: row?.min_amount ?? 0,
    max_amount: row?.max_amount ?? "", max_term_months: row?.max_term_months ?? "", penalty_rate_per_day: row?.penalty_rate_per_day ?? 0,
    lock_in_days: row?.lock_in_days ?? 0, payroll_deductible: row ? !!row.payroll_deductible : true, is_default: !!row?.is_default, is_active: row ? !!row.is_active : true,
  });
  const save = () => {
    const body = { ...f, max_amount: f.max_amount === "" ? null : f.max_amount, max_term_months: f.max_term_months === "" ? null : f.max_term_months };
    (row ? api.put(`/lending/settings/${row.id}`, body) : api.post("/lending/settings", body)).then((r) => onDone(r.message)).catch(onFail);
  };
  return (
    <Modal title={row ? `Setting · ${row.name}` : "New lending setting"} onClose={onClose} size="lg"
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" onClick={save} disabled={!f.name}>Save</button></>}>
      <div className="hr-form">
        <Field label="Name"><input className="input" value={f.name} onChange={set("name")} placeholder="e.g. Salary Loan" /></Field>
        <Field label="For">
          <select className="input" value={f.applies_to} onChange={set("applies_to")}><option value="loan">Loan</option><option value="investment">Investment</option></select>
        </Field>
        <Field label="Interest">
          <select className="input" value={f.interest_type} onChange={set("interest_type")}>
            {f.applies_to === "loan" && <option value="flat">Flat · rate per due</option>}
            <option value="per_month">Per month</option><option value="per_day">Per day</option><option value="fixed">Fixed amount</option>
          </select>
        </Field>
        {f.interest_type === "fixed"
          ? <Field label="Fixed interest"><input type="number" min="0" className="input" value={f.fixed_interest} onChange={set("fixed_interest")} /></Field>
          : <Field label="Rate" hint={f.interest_type === "flat" ? "per due · 0.025 = 2.5%" : "0.02 = 2%"}><input type="number" step="0.0001" min="0" className="input" value={f.interest_rate} onChange={set("interest_rate")} /></Field>}
        <Field label="Minimum amount"><input type="number" min="0" className="input" value={f.min_amount} onChange={set("min_amount")} /></Field>
        <Field label="Maximum amount"><input type="number" min="0" className="input" value={f.max_amount} onChange={set("max_amount")} placeholder="no limit" /></Field>
        {f.applies_to === "loan" ? (
          <>
            <Field label={f.interest_type === "flat" ? "Most dues" : "Longest term (months)"}><input type="number" min="1" className="input" value={f.max_term_months} onChange={set("max_term_months")} /></Field>
            <Field label="Penalty per day" hint="0.001667 = 5% a month on the overdue due"><input type="number" step="0.0001" min="0" className="input" value={f.penalty_rate_per_day} onChange={set("penalty_rate_per_day")} /></Field>
            <label className="hr-check"><input type="checkbox" checked={f.payroll_deductible} onChange={set("payroll_deductible")} /> Can be deducted in payroll</label>
          </>
        ) : (
          <Field label="Lock-in days" hint="Cash-out before this = no interest"><input type="number" min="0" className="input" value={f.lock_in_days} onChange={set("lock_in_days")} /></Field>
        )}
        <label className="hr-check"><input type="checkbox" checked={f.is_default} onChange={set("is_default")} /> Default</label>
        <label className="hr-check"><input type="checkbox" checked={f.is_active} onChange={set("is_active")} /> Active</label>
      </div>
    </Modal>
  );
}