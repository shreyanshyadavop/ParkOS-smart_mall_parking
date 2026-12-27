import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim, fileToBase64 } from "@hatch/space-sdk/client";
import QRCode from "qrcode";
import {
  BarChart3, BellRing, CalendarClock, Camera, Car, ChevronRight, Eye, EyeOff,
  IndianRupee, ClipboardList, KeyRound, LayoutGrid, LogOut, Moon, Plus,
  QrCode, ScanLine, Settings2, ShieldCheck, Sun, Ticket, Trash2,
  Users, Wallet, X,
} from "lucide-react";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";

const FIELDS = actionFields<typeof Actions>();

type State = ApiResponse<typeof api, "getState">;
type Bay = State["bays"][number];
type Session = State["sessions"][number];
type Role = "admin" | "manager" | "valet" | "customer";
type Lang = "en" | "hi";
type View = "overview" | "gate" | "reserve" | "valet" | "staff" | "insights" | "tariff" | "my" | "quickpay";

const T = {
  en: {
    signIn: "Sign in", signUp: "Create account", email: "Email", password: "Password", name: "Full name",
    quickPay: "Quick pay",
    overview: "Overview", gate: "Gate", reserve: "Reservations", valet: "Valet", staff: "Staff",
    insights: "Insights", tariff: "Tariff", my: "My parking", slotMap: "Live slot map",
    free: "Free", occupied: "Occupied", reserved: "Reserved", blocked: "Blocked",
    plate: "Plate number", vehicleType: "Vehicle type", entry: "Vehicle entry", exit: "Vehicle exit",
    checkIn: "Check in & issue ticket", scan: "Scan plate photo", scanNote: "Plate recognition assist — confirm the plate before check-in.",
    make: "Make", model: "Model", color: "Colour", reservationCode: "Reservation code (optional)",
    amountDue: "Amount due", payExit: "Record payment & exit", lookup: "Find my parking",
    plateOrTicket: "Plate number or ticket code", estimate: "Fee estimator", hours: "Stay (hours)",
    bayType: "Bay type", estimatedFee: "Estimated fee", arrival: "Arrival time", book: "Reserve bay",
    heldNote: "Your bay is held from 30 minutes before arrival.",
    requestValet: "Request valet", bringCar: "Bring my car", note: "Note for valet (optional)",
    revenueToday: "Revenue today", carsToday: "Cars today", occupancy: "Occupancy",
    forecast: "Occupancy forecast (estimate)", revenue7: "Revenue — last 7 days",
    addStaff: "Add staff", save: "Save", cancel: "Cancel", signOut: "Sign out",
    noActive: "No vehicle parked right now.", activeNow: "Parked now", history: "Recent visits",
    payNote: "Confirm once payment is received via UPI, card or cash. The payment is recorded in ParkOS.",
    newCustomer: "New customer?", haveAccount: "Already have an account?",
    compact: "Compact", standard: "Standard", suv: "SUV", ev: "EV", accessible: "Accessible", premium: "Premium",
  },
  hi: {
    signIn: "साइन इन करें", signUp: "खाता बनाएं", email: "ईमेल", password: "पासवर्ड", name: "पूरा नाम",
    quickPay: "क्विक पे",
    overview: "अवलोकन", gate: "गेट", reserve: "आरक्षण", valet: "वैले", staff: "स्टाफ",
    insights: "जानकारी", tariff: "शुल्क", my: "मेरी पार्किंग", slotMap: "लाइव स्लॉट मैप",
    free: "खाली", occupied: "भरा हुआ", reserved: "आरक्षित", blocked: "बंद",
    plate: "नंबर प्लेट", vehicleType: "वाहन प्रकार", entry: "वाहन प्रवेश", exit: "वाहन निकास",
    checkIn: "चेक-इन करें और टिकट दें", scan: "प्लेट की फोटो स्कैन करें", scanNote: "प्लेट-स्कैन सहायता — चेक-इन से पहले हमेशा पुष्टि करें।",
    make: "कंपनी", model: "मॉडल", color: "रंग", reservationCode: "आरक्षण कोड (वैकल्पिक)",
    amountDue: "देय राशि", payExit: "भुगतान दर्ज करें और निकास करें", lookup: "मेरी पार्किंग खोजें",
    plateOrTicket: "नंबर प्लेट या टिकट कोड", estimate: "शुल्क अनुमान", hours: "ठहराव (घंटे)",
    bayType: "बे प्रकार", estimatedFee: "अनुमानित शुल्क", arrival: "आगमन समय", book: "बे आरक्षित करें",
    heldNote: "आपकी बे आगमन से 30 मिनट पहले से रखी जाती है।",
    requestValet: "वैले बुलाएं", bringCar: "मेरी कार लाएं", note: "वैले के लिए नोट (वैकल्पिक)",
    revenueToday: "आज की आय", carsToday: "आज की कारें", occupancy: "भरी हुई जगह",
    forecast: "भरी जगह का अनुमान", revenue7: "आय — पिछले 7 दिन",
    addStaff: "स्टाफ जोड़ें", save: "सहेजें", cancel: "रद्द करें", signOut: "साइन आउट",
    noActive: "अभी कोई वाहन पार्क नहीं है।", activeNow: "अभी पार्क है", history: "हाल की यात्राएं",
    payNote: "UPI, कार्ड या नकद भुगतान मिलने पर पुष्टि करें। भुगतान ParkOS में दर्ज होता है।",
    newCustomer: "नए ग्राहक हैं?", haveAccount: "पहले से खाता है?",
    compact: "कॉम्पैक्ट", standard: "स्टैंडर्ड", suv: "SUV", ev: "EV", accessible: "सुलभ", premium: "प्रीमियम",
  },
} as const;
type Dict = (typeof T)["en"];

const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;
const fmtTime = (ms: number) =>
  new Date(ms).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const errMsg = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong. Try again.");

function Btn({ children, onClick, variant = "primary", disabled, type = "button", ariaLabel }: {
  children: ReactNode; onClick?: () => void; variant?: "primary" | "ghost" | "danger";
  disabled?: boolean; type?: "button" | "submit"; ariaLabel?: string;
}) {
  const styles = variant === "primary"
    ? { background: "var(--accent)", color: "var(--accent-ink)" }
    : variant === "danger"
      ? { background: "var(--red-soft)", color: "var(--red)" }
      : { background: "var(--surface-2)", color: "var(--ink)", border: "1px solid var(--line)" };
  return (
    <button type={type} aria-label={ariaLabel} disabled={disabled} onClick={onClick}
      className="inline-flex items-center justify-center gap-2 rounded-[10px] px-4 py-2.5 text-sm font-semibold disabled:opacity-50"
      style={styles}>
      {children}
    </button>
  );
}

function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-2xl border p-4 sm:p-5 ${className}`}
      style={{ background: "var(--surface)", borderColor: "var(--line)" }}>
      {children}
    </section>
  );
}

function Notice({ text, tone = "error" }: { text: string; tone?: "error" | "ok" }) {
  if (!text) return null;
  return (
    <p role="status" className="rounded-[10px] px-3 py-2 text-sm font-medium"
      style={tone === "ok"
        ? { background: "var(--accent-soft)", color: "var(--accent)" }
        : { background: "var(--red-soft)", color: "var(--red)" }}>
      {text}
    </p>
  );
}

function Qr({ value, size = 132 }: { value: string; size?: number }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    let live = true;
    QRCode.toDataURL(value, { width: size * 2, margin: 1 }).then((url) => { if (live) setSrc(url); }).catch(() => {});
    return () => { live = false; };
  }, [value, size]);
  return src
    ? <img src={src} alt={`QR code for ticket ${value}`} width={size} height={size} className="rounded-lg bg-white p-1" />
    : <div className="skeleton" style={{ width: size, height: size }} aria-label="Loading QR code" />;
}

function TicketCard({ ticket, t }: { ticket: Session; t: Dict }) {
  return (
    <div className="flex flex-wrap items-center gap-4 rounded-2xl border p-4"
      style={{ background: "var(--surface-2)", borderColor: "var(--line)" }}>
      <Qr value={ticket.ticketCode} />
      <div className="min-w-[180px] flex-1">
        <p className="text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--dim)" }}>
          {ticket.floor} · {ticket.bayCode} · {t[ticket.bayType]}
        </p>
        <p className="font-display tnum text-2xl font-bold">{ticket.plate}</p>
        <p className="tnum text-sm" style={{ color: "var(--dim)" }}>
          {[ticket.make, ticket.model, ticket.color].filter(Boolean).join(" ") || t[ticket.vehicleType as keyof Dict] || ticket.vehicleType}
        </p>
        <p className="tnum mt-1 text-sm">
          <Ticket size={14} className="mr-1 inline" />{ticket.ticketCode} · {fmtTime(ticket.entryAt)}
        </p>
      </div>
    </div>
  );
}

function Estimator({ t, siteId }: { t: Dict; siteId?: number }) {
  const [hours, setHours] = useState(3);
  const [bayType, setBayType] = useState<"compact" | "standard" | "ev" | "accessible" | "premium">("standard");
  const [result, setResult] = useState<number | null>(null);
  const [error, setError] = useState("");
  const estimate = useMutation({
    mutationFn: () => api.estimateFee({ hours, bayType, ...(siteId ? { siteId } : {}) }),
    onSuccess: (r) => { setResult(r.amount); setError(""); },
    onError: (e) => setError(errMsg(e)),
  });
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor="est-hours">{t.hours}: <span className="tnum">{hours}</span></label>
          <input {...FIELDS.estimateFee.hours} id="est-hours" type="range" step={1} value={hours}
            onChange={(e) => setHours(Number(e.target.value))} aria-label={t.hours} />
        </div>
        <div>
          <label htmlFor="est-type">{t.bayType}</label>
          <select id="est-type" value={bayType} onChange={(e) => setBayType(e.target.value as typeof bayType)}>
            {(["compact", "standard", "ev", "accessible", "premium"] as const).map((k) =>
              <option key={k} value={k}>{t[k]}</option>)}
          </select>
        </div>
      </div>
      <div className="flex items-center justify-between gap-3">
        <Btn onClick={() => estimate.mutate()} disabled={estimate.isPending}>
          <IndianRupee size={16} /> {t.estimate}
        </Btn>
        {result !== null && (
          <p className="text-sm">{t.estimatedFee}: <strong className="tnum text-lg">{inr(result)}</strong></p>
        )}
      </div>
      <Notice text={error} />
    </div>
  );
}

function QuickPay({ t, token }: { t: Dict; token?: string }) {
  const queryClient = useQueryClient();
  const [query, setQuery] = useState("");
  const [method, setMethod] = useState<"UPI" | "Card" | "Cash">("UPI");
  const [found, setFound] = useState<ApiResponse<typeof api, "quickPayLookup"> | null>(null);
  const [done, setDone] = useState("");
  const [error, setError] = useState("");
  const [lostTicket, setLostTicket] = useState(false);
  const lookup = useMutation({
    mutationFn: () => api.quickPayLookup({ query: query.trim(), lostTicket }),
    onSuccess: (r) => { setFound(r); setDone(""); setError(""); },
    onError: (e) => { setFound(null); setError(errMsg(e)); },
  });
  const pay = useMutation({
    mutationFn: () => {
      if (!found) throw new Error("Look up your parking first.");
      return api.recordPaymentAndExit({
        ...(token ? { token } : {}),
        ticketCode: found.ticketCode, amount: found.amount,
        expiresAt: found.expiresAt, signature: found.signature, method,
      });
    },
    onSuccess: (r) => {
      setDone(`Paid ${inr(r.amount)} · ${r.reference}. Gate exit is open.`);
      setFound(null); setQuery("");
      queryClient.invalidateQueries({ queryKey: ["state"] });
    },
    onError: (e) => setError(errMsg(e)),
  });
  return (
    <div className="space-y-3">
      <form className="flex gap-2" onSubmit={(e: FormEvent) => {
        e.preventDefault();
        if (!query.trim()) { setError("Enter your plate number or ticket code."); return; }
        lookup.mutate();
      }}>
        <input {...FIELDS.quickPayLookup.query} aria-label={t.plateOrTicket} placeholder={t.plateOrTicket} value={query}
          onChange={(e) => setQuery(e.target.value.toUpperCase())} className="tnum flex-1" />
        <Btn type="submit" disabled={lookup.isPending}>{t.lookup}</Btn>
      </form>
      <label className="flex items-center gap-2 text-sm" style={{ color: "var(--ink)" }}>
        <input type="checkbox" aria-label="Lost ticket" checked={lostTicket} style={{ width: "auto" }}
          onChange={(e) => setLostTicket(e.target.checked)} />
        Lost ticket (lost-ticket fee applies)
      </label>
      {found && (
        <div className="space-y-3 rounded-xl border p-4" style={{ borderColor: "var(--line)", background: "var(--surface-2)" }}>
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <p className="font-display tnum text-xl font-bold">{found.plateMasked}</p>
              <p className="tnum text-sm" style={{ color: "var(--dim)" }}>
                {found.floor} · {found.bayCode} · {fmtTime(found.entryAt)} · {found.hours}h
              </p>
            </div>
            <p className="text-sm">{t.amountDue}<br /><strong className="tnum text-2xl">{inr(found.amount)}</strong></p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {(["UPI", "Card", "Cash"] as const).map((m) => (
              <button key={m} type="button" aria-label={`Pay by ${m}`} onClick={() => setMethod(m)}
                className="rounded-full px-4 py-2 text-sm font-semibold"
                style={method === m
                  ? { background: "var(--accent)", color: "var(--accent-ink)" }
                  : { background: "var(--surface)", border: "1px solid var(--line)" }}>
                {m}
              </button>
            ))}
            <Btn onClick={() => pay.mutate()} disabled={pay.isPending}>
              <Wallet size={16} /> {t.payExit}
            </Btn>
          </div>
          {method === "UPI" && found.amount > 0 && (
            found.upiVpa ? (
              <div className="flex items-center gap-3">
                <Qr size={96} value={`upi://pay?pa=${encodeURIComponent(found.upiVpa)}&pn=ParkOS&am=${found.amount}&cu=INR&tn=${found.ticketCode}`} />
                <p className="text-xs" style={{ color: "var(--dim)" }}>
                  Scan with any UPI app to pay {inr(found.amount)}.
                  Confirm here once the payment is complete.
                </p>
              </div>
            ) : (
              <p className="text-xs" style={{ color: "var(--dim)" }}>
                UPI QR payment is not available at this mall yet.
                Please pay at the counter, then confirm here.
              </p>
            )
          )}
          <p className="text-xs" style={{ color: "var(--dim)" }}>{t.payNote}</p>
        </div>
      )}
      <Notice text={done} tone="ok" />
      <Notice text={error} />
    </div>
  );
}

function SlotMap({ state, t, token, canBlock }: { state: State; t: Dict; token: string; canBlock: boolean }) {
  const queryClient = useQueryClient();
  const floors = useMemo(() => [...new Set(state.bays.map((b) => b.floor))], [state.bays]);
  const [floor, setFloor] = useState("");
  const activeFloor = floors.includes(floor) ? floor : (floors[0] ?? "");
  const [selected, setSelected] = useState<Bay | null>(null);
  const [error, setError] = useState("");
  const toggleBlock = useMutation({
    mutationFn: (bayId: number) => api.toggleBayBlocked({ token, bayId }),
    onSuccess: () => { setSelected(null); queryClient.invalidateQueries({ queryKey: ["state"] }); },
    onError: (e) => setError(errMsg(e)),
  });
  const floorBays = state.bays.filter((b) => b.floor === activeFloor);
  const zones = [...new Set(floorBays.map((b) => b.zone))];
  const statusStyle = (b: Bay) => b.status === "free"
    ? { background: "var(--bay-free)", borderColor: "var(--bay-free-line)", color: "var(--accent)" }
    : b.status === "occupied"
      ? { background: "var(--ink)", borderColor: "var(--ink)", color: "var(--bg)" }
      : b.status === "reserved"
        ? { background: "var(--amber-soft)", borderColor: "var(--amber)", color: "var(--amber)" }
        : { background: "var(--surface-2)", borderColor: "var(--line)", color: "var(--dim)" };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Floors">
          {floors.map((f) => {
            const fb = state.bays.filter((b) => b.floor === f);
            const free = fb.filter((b) => b.status === "free").length;
            return (
              <button key={f} role="tab" aria-selected={f === activeFloor} aria-label={`${f}, ${free} free`}
                onClick={() => setFloor(f)}
                className="rounded-full px-4 py-2 text-sm font-semibold"
                style={f === activeFloor
                  ? { background: "var(--accent)", color: "var(--accent-ink)" }
                  : { background: "var(--surface-2)", border: "1px solid var(--line)" }}>
                {f} · <span className="tnum">{free}</span> {t.free.toLowerCase()}
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap gap-3 text-xs font-medium" style={{ color: "var(--dim)" }}>
          {([["free", "var(--bay-free-line)"], ["occupied", "var(--ink)"], ["reserved", "var(--amber)"], ["blocked", "var(--line)"]] as const).map(([k, c]) => (
            <span key={k} className="inline-flex items-center gap-1.5">
              <span className="inline-block h-3 w-3 rounded" style={{ background: c }} />{t[k]}
            </span>
          ))}
        </div>
      </div>
      {zones.map((zone) => (
        <div key={zone}>
          <p className="mb-2 text-xs font-bold uppercase tracking-wider" style={{ color: "var(--dim)" }}>
            Zone {zone}
          </p>
          <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-6 lg:grid-cols-10">
            {floorBays.filter((b) => b.zone === zone).map((b) => (
              <button key={b.id} aria-label={`Bay ${b.code}, ${t[b.type]}, ${t[b.status]}${b.plate ? `, ${b.plate}` : ""}`}
                onClick={() => setSelected(b)}
                className="rounded-lg border px-1 py-2 text-center"
                style={{ ...statusStyle(b), outline: selected?.id === b.id ? "2px solid var(--accent)" : "none" }}>
                <span className="tnum block text-[12px] font-bold leading-tight">{b.code}</span>
                <span className="block text-[10px] leading-tight opacity-80">{t[b.type]}</span>
              </button>
            ))}
          </div>
        </div>
      ))}
      {selected && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3"
          style={{ borderColor: "var(--line)", background: "var(--surface-2)" }}>
          <p className="tnum text-sm">
            <strong>{selected.code}</strong> · {selected.floor} · {t[selected.type]} · {t[selected.status]}
            {selected.plate && <> · {selected.plate}{selected.entryAt ? ` · ${fmtTime(selected.entryAt)}` : ""}</>}
          </p>
          <div className="flex gap-2">
            {canBlock && selected.status !== "occupied" && (
              <Btn variant="ghost" disabled={toggleBlock.isPending}
                onClick={() => toggleBlock.mutate(selected.id)}>
                {selected.status === "blocked" ? "Unblock bay" : "Block for maintenance"}
              </Btn>
            )}
            <Btn variant="ghost" ariaLabel="Close bay details" onClick={() => setSelected(null)}>
              <X size={16} />
            </Btn>
          </div>
        </div>
      )}
      <Notice text={error} />
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-2xl border p-4" style={{ background: "var(--surface)", borderColor: "var(--line)" }}>
      <p className="text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--dim)" }}>{label}</p>
      <p className="font-display tnum mt-1 text-[26px] font-bold leading-none">{value}</p>
      {sub && <p className="tnum mt-1 text-xs" style={{ color: "var(--dim)" }}>{sub}</p>}
    </div>
  );
}

function Overview({ state, t, token }: { state: State; t: Dict; token: string }) {
  const total = state.bays.length;
  const free = state.bays.filter((b) => b.status === "free").length;
  const occupied = state.bays.filter((b) => b.status === "occupied").length;
  const reserved = state.bays.filter((b) => b.status === "reserved").length;
  const staff = state.user.role !== "customer";
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label={t.occupancy} value={`${total ? Math.round((occupied / total) * 100) : 0}%`}
          sub={`${occupied}/${total} bays`} />
        <Stat label={t.free} value={String(free)} sub={`${reserved} ${t.reserved.toLowerCase()}`} />
        {state.user.role === "admin" || state.user.role === "manager"
          ? <Stat label={t.revenueToday} value={inr(state.insights.revenueToday)} sub={`${state.insights.carsToday} ${t.carsToday.toLowerCase()}`} />
          : <Stat label={t.activeNow} value={String(state.sessions.length)} sub={state.sessions[0]?.bayCode ?? "—"} />}
        <Stat label={t.reserved} value={String(state.reservations.filter((r) => r.status === "booked").length)}
          sub={state.reservations[0] ? fmtTime(state.reservations[0].arriveAt) : "—"} />
      </div>
      <Card>
        <h2 className="font-display mb-4 text-lg font-bold">{t.slotMap}</h2>
        <SlotMap state={state} t={t} token={token}
          canBlock={state.user.role === "admin" || state.user.role === "manager"} />
      </Card>
      {staff && (
        <Card>
          <h2 className="font-display mb-3 text-lg font-bold">{t.activeNow} ({state.sessions.length})</h2>
          {state.sessions.length === 0
            ? <p className="text-sm" style={{ color: "var(--dim)" }}>{t.noActive}</p>
            : (
              <ul className="divide-y" style={{ borderColor: "var(--line)" }}>
                {state.sessions.map((s) => (
                  <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                    <span className="tnum font-semibold">{s.plate}
                      {s.overstay && (
                        <span className="ml-2 rounded-full px-2 py-0.5 text-[11px] font-bold"
                          style={{ background: "var(--amber-soft)", color: "var(--amber)" }}>
                          Overstay {s.hoursParked}h
                        </span>
                      )}
                    </span>
                    <span style={{ color: "var(--dim)" }}>
                      {[s.make, s.model, s.color].filter(Boolean).join(" ") || t[s.vehicleType as keyof Dict] || s.vehicleType}
                    </span>
                    <span className="tnum">{s.floor} · {s.bayCode}</span>
                    <span className="tnum" style={{ color: "var(--dim)" }}>{fmtTime(s.entryAt)}</span>
                  </li>
                ))}
              </ul>
            )}
        </Card>
      )}
    </div>
  );
}

function Gate({ state, t, token, queue, onQueue, onDiscardQueued, onSync, online }: {
  state: State; t: Dict; token: string; queue: QueueItem[];
  onQueue: (item: QueueItem) => void; onDiscardQueued: (id: string) => void;
  onSync: () => void; online: boolean;
}) {
  const queryClient = useQueryClient();
  const [plate, setPlate] = useState("");
  const [vehicleType, setVehicleType] = useState<"compact" | "standard" | "suv" | "ev" | "accessible" | "premium">("standard");
  const [make, setMake] = useState(""); const [model, setModel] = useState(""); const [color, setColor] = useState("");
  const [reservationCode, setReservationCode] = useState("");
  const [ticket, setTicket] = useState<Session | null>(null);
  const [scanNote, setScanNote] = useState("");
  const [error, setError] = useState("");
  const [exitQuery, setExitQuery] = useState("");
  const [quote, setQuote] = useState<ApiResponse<typeof api, "exitQuote"> | null>(null);
  const [method, setMethod] = useState<"UPI" | "Card" | "Cash">("UPI");
  const [exitDone, setExitDone] = useState("");
  const [lostTicket, setLostTicket] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["state"] });
  const scan = useMutation({
    mutationFn: async (file: File) => {
      const image = await fileToBase64(file);
      return api.scanPlate({ token, image });
    },
    onSuccess: (r) => {
      if (r.plate) setPlate(r.plate);
      if (r.make) setMake(r.make);
      if (r.model) setModel(r.model);
      if (r.color) setColor(r.color);
      setScanNote(r.plate
        ? `Read ${r.plate} (confidence: ${r.confidence || "unknown"}). Confirm before check-in.`
        : "Could not read a plate from that photo. Type it in.");
      setError("");
    },
    onError: (e) => setError(errMsg(e)),
  });
  const queueEntry = () => {
    onQueue({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, queuedAt: Date.now(),
      payload: { plate, vehicleType, make, model, color, reservationCode, siteId: state.currentSite.id },
    });
    setScanNote(`Offline — entry for ${plate} queued on this device. It will sync automatically when connection returns.`);
    setPlate(""); setMake(""); setModel(""); setColor(""); setReservationCode("");
  };
  const entry = useMutation({
    mutationFn: () => api.gateEntry({
      token, plate, vehicleType, make, model, color, reservationCode, siteId: state.currentSite.id,
    }),
    onSuccess: (r) => {
      setTicket(r.ticket); setError("");
      setScanNote(`Plate verified · ${r.plateState}`);
      setPlate(""); setMake(""); setModel(""); setColor(""); setReservationCode("");
      invalidate();
    },
    onError: (e) => {
      const msg = errMsg(e);
      if (!navigator.onLine || /fetch|network|offline/i.test(msg)) queueEntry();
      else setError(msg);
    },
  });
  const getQuote = useMutation({
    mutationFn: (query: string) => api.exitQuote({ token, query: query.trim(), lostTicket }),
    onSuccess: (r) => { setQuote(r); setExitDone(""); setError(""); },
    onError: (e) => { setQuote(null); setError(errMsg(e)); },
  });
  const payExit = useMutation({
    mutationFn: () => {
      if (!quote) throw new Error("Get the exit quote first.");
      return api.recordPaymentAndExit({
        token, ticketCode: quote.ticket.ticketCode, amount: quote.amount,
        expiresAt: quote.expiresAt, signature: quote.signature, method,
      });
    },
    onSuccess: (r) => {
      setExitDone(`Paid ${inr(r.amount)} · ${r.reference}. Open the gate.`);
      setQuote(null); setExitQuery(""); invalidate();
    },
    onError: (e) => setError(errMsg(e)),
  });

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <h2 className="font-display mb-1 flex items-center gap-2 text-lg font-bold">
          <ScanLine size={19} /> {t.entry}
        </h2>
        <p className="mb-4 text-xs" style={{ color: "var(--dim)" }}>{t.scanNote}</p>
        <form className="space-y-3" onSubmit={(e: FormEvent) => {
          e.preventDefault();
          if (plate.trim().length < 4) { setError("Enter the plate number."); return; }
          if (!parsePlate(plate).valid) {
            setError("Plate format looks invalid. Expected an Indian plate like DL8CAF1234.");
            return;
          }
          setError("");
          if (!online) { queueEntry(); return; }
          entry.mutate();
        }}>
          <div className="flex gap-2">
            <div className="flex-1">
              <label htmlFor="gate-plate">{t.plate}</label>
              <input {...FIELDS.gateEntry.plate} id="gate-plate" className="tnum font-display text-lg font-bold uppercase tracking-wider"
                placeholder="DL8CAF1234" value={plate}
                onChange={(e) => setPlate(e.target.value.toUpperCase())} />
              <PlateHint plate={plate} />
            </div>
            <div className="flex items-end">
              <input ref={fileRef} type="file" accept="image/jpeg,image/png" className="hidden"
                aria-label={t.scan}
                onChange={(e) => { const f = e.target.files?.[0]; if (f) scan.mutate(f); e.target.value = ""; }} />
              <Btn variant="ghost" disabled={scan.isPending} onClick={() => fileRef.current?.click()}>
                <Camera size={16} /> {scan.isPending ? "Reading…" : t.scan}
              </Btn>
            </div>
          </div>
          {scanNote && <Notice text={scanNote} tone="ok" />}
          <div>
            <label htmlFor="gate-type">{t.vehicleType}</label>
            <select id="gate-type" value={vehicleType}
              onChange={(e) => setVehicleType(e.target.value as typeof vehicleType)}>
              {(["compact", "standard", "suv", "ev", "accessible", "premium"] as const).map((k) =>
                <option key={k} value={k}>{t[k]}</option>)}
            </select>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div><label htmlFor="gate-make">{t.make}</label>
              <input {...FIELDS.gateEntry.make} id="gate-make" value={make} onChange={(e) => setMake(e.target.value)} placeholder="Hyundai" /></div>
            <div><label htmlFor="gate-model">{t.model}</label>
              <input {...FIELDS.gateEntry.model} id="gate-model" value={model} onChange={(e) => setModel(e.target.value)} placeholder="Creta" /></div>
            <div><label htmlFor="gate-color">{t.color}</label>
              <input {...FIELDS.gateEntry.color} id="gate-color" value={color} onChange={(e) => setColor(e.target.value)} placeholder="White" /></div>
          </div>
          <div>
            <label htmlFor="gate-rsv">{t.reservationCode}</label>
            <input {...FIELDS.gateEntry.reservationCode} id="gate-rsv" className="tnum uppercase" value={reservationCode}
              onChange={(e) => setReservationCode(e.target.value.toUpperCase())} placeholder="RSV-XXXXXX" />
          </div>
          <Btn type="submit" disabled={entry.isPending}>
            <Car size={16} /> {entry.isPending ? "Allocating bay…" : t.checkIn}
          </Btn>
        </form>
        {ticket && <div className="mt-4"><TicketCard ticket={ticket} t={t} /></div>}
        {queue.length > 0 && (
          <div className="mt-4 rounded-xl border p-3" style={{ borderColor: "var(--amber)", background: "var(--amber-soft)" }}>
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-bold" style={{ color: "var(--amber)" }}>
                {queue.length} gate {queue.length === 1 ? "entry" : "entries"} queued on this device
              </p>
              <Btn variant="ghost" onClick={onSync} disabled={!online}>Sync now</Btn>
            </div>
            <ul className="mt-2 space-y-1.5 text-sm">
              {queue.map((q) => (
                <li key={q.id} className="flex flex-wrap items-center justify-between gap-2">
                  <span className="tnum">{q.payload.plate} · {fmtTime(q.queuedAt)}
                    {q.error && <span style={{ color: "var(--red)" }}> · {q.error}</span>}</span>
                  <Btn variant="danger" ariaLabel={`Discard queued entry ${q.payload.plate}`}
                    onClick={() => onDiscardQueued(q.id)}>Discard</Btn>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Card>

      <Card>
        <h2 className="font-display mb-4 flex items-center gap-2 text-lg font-bold">
          <Wallet size={19} /> {t.exit}
        </h2>
        <form className="flex gap-2" onSubmit={(e: FormEvent) => {
          e.preventDefault();
          if (!exitQuery.trim()) { setError("Enter a plate or ticket code."); return; }
          getQuote.mutate(exitQuery);
        }}>
          <input {...FIELDS.exitQuote.query} aria-label={t.plateOrTicket} placeholder={t.plateOrTicket} className="tnum flex-1 uppercase"
            value={exitQuery} onChange={(e) => setExitQuery(e.target.value.toUpperCase())} />
          <Btn type="submit" disabled={getQuote.isPending}>{t.lookup}</Btn>
        </form>
        <label className="mt-2 flex items-center gap-2 text-sm" style={{ color: "var(--ink)" }}>
          <input type="checkbox" aria-label="Lost ticket" checked={lostTicket} style={{ width: "auto" }}
            onChange={(e) => setLostTicket(e.target.checked)} />
          Lost ticket (fee {inr(state.tariff.lostTicketFee)})
        </label>
        {quote && (
          <div className="mt-4 space-y-3">
            <TicketCard ticket={quote.ticket} t={t} />
            <div className="flex flex-wrap items-end justify-between gap-2">
              <p className="tnum text-sm" style={{ color: "var(--dim)" }}>
                {quote.minutes} min · {quote.hours}h billed · {t[quote.ticket.bayType]} bay
              </p>
              <p className="text-sm">{t.amountDue} <strong className="tnum text-2xl">{inr(quote.amount)}</strong></p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {(["UPI", "Card", "Cash"] as const).map((m) => (
                <button key={m} type="button" aria-label={`Pay by ${m}`} onClick={() => setMethod(m)}
                  className="rounded-full px-4 py-2 text-sm font-semibold"
                  style={method === m
                    ? { background: "var(--accent)", color: "var(--accent-ink)" }
                    : { background: "var(--surface-2)", border: "1px solid var(--line)" }}>
                  {m}
                </button>
              ))}
              <Btn onClick={() => payExit.mutate()} disabled={payExit.isPending}>{t.payExit}</Btn>
            </div>
            <p className="text-xs" style={{ color: "var(--dim)" }}>{t.payNote}</p>
          </div>
        )}
        <div className="mt-3 space-y-2">
          <Notice text={exitDone} tone="ok" />
          <Notice text={error} />
        </div>
        <div className="mt-5 border-t pt-4" style={{ borderColor: "var(--line)" }}>
          <h3 className="font-display mb-2 text-sm font-bold">{t.activeNow}</h3>
          <div className="flex flex-wrap gap-2">
            {state.sessions.slice(0, 12).map((s) => (
              <button key={s.id} aria-label={`Exit quote for ${s.plate}`}
                onClick={() => { setExitQuery(s.plate); getQuote.mutate(s.plate); }}
                className="tnum rounded-full px-3 py-1.5 text-xs font-semibold"
                style={{ background: "var(--surface-2)", border: "1px solid var(--line)" }}>
                {s.plate} · {s.bayCode}{s.overstay ? ` · overstay ${s.hoursParked}h` : ""}
              </button>
            ))}
            {state.sessions.length === 0 && (
              <p className="text-sm" style={{ color: "var(--dim)" }}>{t.noActive}</p>
            )}
          </div>
        </div>
      </Card>
    </div>
  );
}

function Reserve({ state, t, token }: { state: State; t: Dict; token: string }) {
  const queryClient = useQueryClient();
  const [plate, setPlate] = useState("");
  const [vehicleType, setVehicleType] = useState<"compact" | "standard" | "suv" | "ev" | "accessible" | "premium">("standard");
  const [when, setWhen] = useState(() => {
    const d = new Date(Date.now() + 3600000);
    d.setMinutes(0, 0, 0);
    return d.toISOString().slice(0, 16);
  });
  const [done, setDone] = useState("");
  const [error, setError] = useState("");
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["state"] });
  const book = useMutation({
    mutationFn: () => api.reserve({ token, plate, vehicleType, arriveAt: new Date(when).getTime(), siteId: state.currentSite.id }),
    onSuccess: (r) => {
      setDone(`Reserved ${r.floor} · ${r.bayCode}. Code ${r.code} — show it at the gate.`);
      setPlate(""); setError(""); invalidate();
    },
    onError: (e) => setError(errMsg(e)),
  });
  const cancel = useMutation({
    mutationFn: (id: number) => api.cancelReservation({ token, id }),
    onSuccess: invalidate,
    onError: (e) => setError(errMsg(e)),
  });
  const canBook = state.user.role === "customer" || state.user.role === "admin" || state.user.role === "manager";
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {canBook && (
        <Card>
          <h2 className="font-display mb-1 flex items-center gap-2 text-lg font-bold">
            <CalendarClock size={19} /> {t.book}
          </h2>
          <p className="mb-4 text-xs" style={{ color: "var(--dim)" }}>{t.heldNote}</p>
          <form className="space-y-3" onSubmit={(e: FormEvent) => {
            e.preventDefault();
            if (plate.trim().length < 4) { setError("Enter the plate number."); return; }
            if (!when) { setError("Choose an arrival time."); return; }
            book.mutate();
          }}>
            <div>
              <label htmlFor="rsv-plate">{t.plate}</label>
              <input {...FIELDS.reserve.plate} id="rsv-plate" className="tnum uppercase" placeholder="DL8CAF1234" value={plate}
                onChange={(e) => setPlate(e.target.value.toUpperCase())} />
              <PlateHint plate={plate} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="rsv-type">{t.vehicleType}</label>
                <select id="rsv-type" value={vehicleType}
                  onChange={(e) => setVehicleType(e.target.value as typeof vehicleType)}>
                  {(["compact", "standard", "suv", "ev", "accessible", "premium"] as const).map((k) =>
                    <option key={k} value={k}>{t[k]}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="rsv-when">{t.arrival}</label>
                <input id="rsv-when" type="datetime-local" value={when}
                  onChange={(e) => setWhen(e.target.value)} />
              </div>
            </div>
            <Btn type="submit" disabled={book.isPending}>{t.book}</Btn>
          </form>
          <div className="mt-3 space-y-2"><Notice text={done} tone="ok" /><Notice text={error} /></div>
        </Card>
      )}
      <Card>
        <h2 className="font-display mb-3 text-lg font-bold">{t.reserve}</h2>
        {state.reservations.length === 0
          ? <p className="text-sm" style={{ color: "var(--dim)" }}>No upcoming reservations.</p>
          : (
            <ul className="space-y-2">
              {state.reservations.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3 text-sm"
                  style={{ borderColor: "var(--line)", background: "var(--surface-2)" }}>
                  <div>
                    <p className="tnum font-bold">{r.plate} <span className="font-medium" style={{ color: "var(--dim)" }}>· {r.code}</span></p>
                    <p className="tnum" style={{ color: "var(--dim)" }}>
                      {r.floor} · {r.bayCode} · {fmtTime(r.arriveAt)} · {r.status}
                      {state.user.role !== "customer" && ` · ${r.customerName}`}
                    </p>
                  </div>
                  {r.status === "booked" && state.user.role !== "valet" && (
                    <Btn variant="danger" disabled={cancel.isPending}
                      ariaLabel={`Cancel reservation ${r.code}`} onClick={() => cancel.mutate(r.id)}>
                      {t.cancel}
                    </Btn>
                  )}
                </li>
              ))}
            </ul>
          )}
      </Card>
    </div>
  );
}

const VALET_LABEL: Record<string, string> = {
  requested: "Waiting for valet", accepted: "Valet on the way", parked: "Parked by valet",
  retrieval_requested: "Retrieval requested", delivered: "Delivered", cancelled: "Cancelled",
};

function Valet({ state, t, token }: { state: State; t: Dict; token: string }) {
  const queryClient = useQueryClient();
  const [plate, setPlate] = useState(state.sessions[0]?.plate ?? "");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [bayCodes, setBayCodes] = useState<Record<number, string>>({});
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["state"] });
  const request = useMutation({
    mutationFn: (kind: "park" | "retrieve") => api.valetRequest({ token, plate, note, kind }),
    onSuccess: (_r, kind) => {
      setDone(kind === "park" ? "Valet requested. Stay near the drop-off point." : "Retrieval requested. Your car is being brought up.");
      setError(""); invalidate();
    },
    onError: (e) => setError(errMsg(e)),
  });
  const update = useMutation({
    mutationFn: (args: { id: number; status: "accepted" | "parked" | "delivered" | "cancelled" }) =>
      api.valetUpdate({ token, id: args.id, status: args.status, bayCode: bayCodes[args.id] ?? "" }),
    onSuccess: invalidate,
    onError: (e) => setError(errMsg(e)),
  });
  const isCustomer = state.user.role === "customer";
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {isCustomer && (
        <Card>
          <h2 className="font-display mb-4 flex items-center gap-2 text-lg font-bold">
            <BellRing size={19} /> {t.valet}
          </h2>
          <div className="space-y-3">
            <div>
              <label htmlFor="valet-plate">{t.plate}</label>
              <input {...FIELDS.valetRequest.plate} id="valet-plate" className="tnum uppercase" placeholder="DL8CAF1234" value={plate}
                onChange={(e) => setPlate(e.target.value.toUpperCase())} />
              <PlateHint plate={plate} />
            </div>
            <div>
              <label htmlFor="valet-note">{t.note}</label>
              <input {...FIELDS.valetRequest.note} id="valet-note" value={note} onChange={(e) => setNote(e.target.value)}
                placeholder="Near Gate 2, white Creta" />
            </div>
            <div className="flex flex-wrap gap-2">
              <Btn disabled={request.isPending} onClick={() => {
                if (plate.trim().length < 4) { setError("Enter the plate number."); return; }
                request.mutate("park");
              }}>{t.requestValet}</Btn>
              <Btn variant="ghost" disabled={request.isPending} onClick={() => {
                if (plate.trim().length < 4) { setError("Enter the plate number."); return; }
                request.mutate("retrieve");
              }}>{t.bringCar}</Btn>
            </div>
            <Notice text={done} tone="ok" />
          </div>
        </Card>
      )}
      <Card className={isCustomer ? "" : "lg:col-span-2"}>
        <h2 className="font-display mb-3 text-lg font-bold">
          {isCustomer ? "Your valet requests" : "Valet queue"}
        </h2>
        {state.valet.length === 0
          ? <p className="text-sm" style={{ color: "var(--dim)" }}>No valet requests right now.</p>
          : (
            <ul className="space-y-2">
              {state.valet.map((v) => (
                <li key={v.id} className="rounded-xl border p-3 text-sm"
                  style={{ borderColor: "var(--line)", background: "var(--surface-2)" }}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="tnum font-bold">{v.plate}
                      <span className="ml-2 rounded-full px-2.5 py-0.5 text-xs font-semibold"
                        style={{ background: "var(--accent-soft)", color: "var(--accent)" }}>
                        {VALET_LABEL[v.status] ?? v.status}
                      </span>
                    </p>
                    <p className="tnum" style={{ color: "var(--dim)" }}>{fmtTime(v.createdAt)}</p>
                  </div>
                  <p style={{ color: "var(--dim)" }}>
                    {v.customerName}{v.note && ` · ${v.note}`}
                    {v.bayCode && ` · Bay ${v.bayCode}`}
                    {v.valetName && ` · Valet: ${v.valetName}`}
                  </p>
                  {!isCustomer && v.status !== "delivered" && v.status !== "cancelled" && (
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      {v.status === "requested" && (
                        <Btn disabled={update.isPending} onClick={() => update.mutate({ id: v.id, status: "accepted" })}>
                          Accept
                        </Btn>
                      )}
                      {(v.status === "accepted" || v.status === "requested") && (
                        <>
                          <input {...FIELDS.valetUpdate.bayCode} aria-label={`Bay code for ${v.plate}`} placeholder="Bay code"
                            className="tnum" style={{ width: 110 }}
                            value={bayCodes[v.id] ?? ""}
                            onChange={(e) => setBayCodes({ ...bayCodes, [v.id]: e.target.value.toUpperCase() })} />
                          <Btn variant="ghost" disabled={update.isPending}
                            onClick={() => update.mutate({ id: v.id, status: "parked" })}>
                            Mark parked
                          </Btn>
                        </>
                      )}
                      {v.status === "retrieval_requested" && (
                        <Btn disabled={update.isPending} onClick={() => update.mutate({ id: v.id, status: "delivered" })}>
                          Mark delivered
                        </Btn>
                      )}
                      <Btn variant="danger" disabled={update.isPending}
                        ariaLabel={`Cancel valet request for ${v.plate}`}
                        onClick={() => update.mutate({ id: v.id, status: "cancelled" })}>
                        {t.cancel}
                      </Btn>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        <div className="mt-3"><Notice text={error} /></div>
      </Card>
    </div>
  );
}

const STATE_CODES: Record<string, string> = {
  DL: "Delhi", UP: "Uttar Pradesh", MH: "Maharashtra", HR: "Haryana", RJ: "Rajasthan",
  GJ: "Gujarat", KA: "Karnataka", TN: "Tamil Nadu", WB: "West Bengal", MP: "Madhya Pradesh",
  PB: "Punjab", KL: "Kerala", TS: "Telangana", AP: "Andhra Pradesh", BR: "Bihar",
  UK: "Uttarakhand", HP: "Himachal Pradesh", GA: "Goa", CH: "Chandigarh", JK: "Jammu & Kashmir",
  OD: "Odisha", AS: "Assam", JH: "Jharkhand", CG: "Chhattisgarh",
};
function parsePlate(raw: string): { valid: boolean; state: string } {
  const plate = raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (/^[0-9]{2}BH[0-9]{4}[A-Z]{1,2}$/.test(plate)) return { valid: true, state: "Bharat (BH) series" };
  const m = plate.match(/^([A-Z]{2})[0-9]{1,2}[A-Z]{1,3}[0-9]{4}$/);
  if (!m || !m[1]) return { valid: false, state: "" };
  const state = STATE_CODES[m[1]];
  return state ? { valid: true, state } : { valid: false, state: "" };
}
function PlateHint({ plate }: { plate: string }) {
  if (plate.replace(/[^A-Z0-9]/gi, "").length < 4) return null;
  const parsed = parsePlate(plate);
  return (
    <p className="mt-1 text-xs font-medium" style={{ color: parsed.valid ? "var(--accent)" : "var(--amber)" }}>
      {parsed.valid ? `Indian plate · ${parsed.state}` : "Format looks off — expected like DL8CAF1234"}
    </p>
  );
}

type QueueItem = {
  id: string; queuedAt: number; error?: string;
  payload: { plate: string; vehicleType: "compact" | "standard" | "suv" | "ev" | "accessible" | "premium";
    make: string; model: string; color: string; reservationCode: string; siteId?: number };
};
const QUEUE_KEY = "parkos-entry-queue";
function loadQueue(): QueueItem[] {
  try { return JSON.parse(localStorage.getItem(QUEUE_KEY) ?? "[]") as QueueItem[]; }
  catch { return []; }
}
function saveQueue(items: QueueItem[]) { localStorage.setItem(QUEUE_KEY, JSON.stringify(items)); }

function Staff({ state, t, token }: { state: State; t: Dict; token: string }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(""); const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<"manager" | "valet">("valet");
  const [siteId, setSiteId] = useState(state.currentSite.id);
  const [error, setError] = useState(""); const [done, setDone] = useState("");
  const [editing, setEditing] = useState<{ id: number; name: string; active: boolean; password: string } | null>(null);
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["state"] });
  const create = useMutation({
    mutationFn: () => api.createStaff({ token, name, email, password, role, siteId }),
    onSuccess: () => { setDone(`Created ${role} account for ${email}.`); setName(""); setEmail(""); setPassword(""); setError(""); invalidate(); },
    onError: (e) => setError(errMsg(e)),
  });
  const update = useMutation({
    mutationFn: () => {
      if (!editing) throw new Error("Nothing to save.");
      return api.updateStaff({ token, ...editing });
    },
    onSuccess: () => { setEditing(null); invalidate(); },
    onError: (e) => setError(errMsg(e)),
  });
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);
  const remove = useMutation({
    mutationFn: (id: number) => api.deleteStaff({ token, id }),
    onSuccess: invalidate,
    onError: (e) => setError(errMsg(e)),
  });
  const siteName = (id: number | null) =>
    id === null ? "All sites" : (state.sites.find((x) => x.id === id)?.name ?? `Site ${id}`);
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <h2 className="font-display mb-4 flex items-center gap-2 text-lg font-bold">
          <Plus size={19} /> {t.addStaff}
        </h2>
        <form className="space-y-3" onSubmit={(e: FormEvent) => {
          e.preventDefault();
          if (name.trim().length < 2) { setError("Enter the staff member's name."); return; }
          if (!email.includes("@")) { setError("Enter a valid email."); return; }
          if (password.length < 8) { setError("Password must be at least 8 characters."); return; }
          create.mutate();
        }}>
          <div><label htmlFor="staff-name">{t.name}</label>
            <input {...FIELDS.createStaff.name} id="staff-name" value={name} onChange={(e) => setName(e.target.value)} /></div>
          <div><label htmlFor="staff-email">{t.email}</label>
            <input {...FIELDS.createStaff.email} id="staff-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
          <div><label htmlFor="staff-pass">{t.password}</label>
            <input {...FIELDS.createStaff.password} id="staff-pass" type="password" value={password} onChange={(e) => setPassword(e.target.value)} /></div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="staff-role">Role</label>
              <select id="staff-role" value={role} onChange={(e) => setRole(e.target.value as typeof role)}>
                {state.user.role === "admin" && <option value="manager">Manager</option>}
                <option value="valet">Valet</option>
              </select>
            </div>
            {state.user.role === "admin" && (
              <div>
                <label htmlFor="staff-site">Site</label>
                <select id="staff-site" value={siteId} onChange={(e) => setSiteId(Number(e.target.value))}>
                  {state.sites.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </select>
              </div>
            )}
          </div>
          <Btn type="submit" disabled={create.isPending}>{t.addStaff}</Btn>
          <p className="text-xs" style={{ color: "var(--dim)" }}>
            They will set their own password at first sign-in.
          </p>
        </form>
        <div className="mt-3 space-y-2"><Notice text={done} tone="ok" /><Notice text={error} /></div>
      </Card>
      <Card>
        <h2 className="font-display mb-3 flex items-center gap-2 text-lg font-bold">
          <Users size={19} /> {t.staff} ({state.staff.length})
        </h2>
        <ul className="space-y-2">
          {state.staff.map((u) => (
            <li key={u.id} className="rounded-xl border p-3 text-sm"
              style={{ borderColor: "var(--line)", background: "var(--surface-2)" }}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-bold">{u.name}
                    <span className="ml-2 rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize"
                      style={{ background: "var(--accent-soft)", color: "var(--accent)" }}>{u.role}</span>
                    {!u.active && <span className="ml-2 text-xs font-semibold" style={{ color: "var(--red)" }}>Inactive</span>}
                  </p>
                  <p style={{ color: "var(--dim)" }}>{u.email} · {siteName(u.siteId)}</p>
                </div>
                {u.id !== state.user.id && (
                  <div className="flex gap-2">
                    <Btn variant="ghost" ariaLabel={`Edit ${u.name}`}
                      onClick={() => setEditing({ id: u.id, name: u.name, active: u.active, password: "" })}>
                      Edit
                    </Btn>
                    {confirmDelete === u.id ? (
                      <>
                        <Btn variant="danger" ariaLabel={`Confirm delete ${u.name}`} disabled={remove.isPending}
                          onClick={() => { remove.mutate(u.id); setConfirmDelete(null); }}>
                          Delete?
                        </Btn>
                        <Btn variant="ghost" ariaLabel="Keep account" onClick={() => setConfirmDelete(null)}>
                          Keep
                        </Btn>
                      </>
                    ) : (
                      <Btn variant="danger" ariaLabel={`Delete ${u.name}`} disabled={remove.isPending}
                        onClick={() => setConfirmDelete(u.id)}>
                        <Trash2 size={15} />
                      </Btn>
                    )}
                  </div>
                )}
              </div>
              {editing?.id === u.id && (
                <div className="mt-3 space-y-2">
                  <input {...FIELDS.updateStaff.name} aria-label="Staff name" value={editing.name}
                    onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
                  <input {...FIELDS.updateStaff.password} aria-label="New password (leave blank to keep)" type="password"
                    placeholder="New password (leave blank to keep)" value={editing.password}
                    onChange={(e) => setEditing({ ...editing, password: e.target.value })} />
                  <label className="flex items-center gap-2 text-sm" style={{ color: "var(--ink)" }}>
                    <input type="checkbox" aria-label="Active account" checked={editing.active} style={{ width: "auto" }}
                      onChange={(e) => setEditing({ ...editing, active: e.target.checked })} />
                    Active account
                  </label>
                  <div className="flex gap-2">
                    <Btn disabled={update.isPending} onClick={() => update.mutate()}>{t.save}</Btn>
                    <Btn variant="ghost" onClick={() => setEditing(null)}>{t.cancel}</Btn>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

function Insights({ state, t }: { state: State; t: Dict }) {
  const maxRevenue = Math.max(1, ...state.insights.revenueByDay.map((d) => d.amount));
  const overstays = state.sessions.filter((s) => s.overstay);
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label={t.revenueToday} value={inr(state.insights.revenueToday)} />
        <Stat label="Revenue — 7 days" value={inr(state.insights.revenueWeek)} />
        <Stat label={t.carsToday} value={String(state.insights.carsToday)} />
        <Stat label="Avg stay" value={`${Math.floor(state.insights.avgStayMinutes / 60)}h ${state.insights.avgStayMinutes % 60}m`} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <h2 className="font-display mb-4 flex items-center gap-2 text-lg font-bold">
            <BarChart3 size={19} /> {t.revenue7}
          </h2>
          <div className="flex h-40 items-end gap-2" role="img" aria-label="Bar chart of revenue for the last seven days">
            {state.insights.revenueByDay.map((d) => (
              <div key={d.label} className="flex flex-1 flex-col items-center gap-1">
                <span className="tnum text-[11px] font-semibold">{inr(d.amount)}</span>
                <div className="w-full rounded-t-md" style={{
                  height: `${Math.max(4, (d.amount / maxRevenue) * 110)}px`, background: "var(--accent)",
                }} />
                <span className="text-[11px]" style={{ color: "var(--dim)" }}>{d.label} · {d.cars}</span>
              </div>
            ))}
          </div>
        </Card>
        <Card>
          <h2 className="font-display mb-1 text-lg font-bold">{t.forecast}</h2>
          <p className="mb-4 text-xs" style={{ color: "var(--dim)" }}>
            Estimate based on recent occupancy patterns.
          </p>
          <div className="space-y-2.5">
            {state.insights.forecast.map((f) => (
              <div key={f.label} className="flex items-center gap-3 text-sm">
                <span className="tnum w-16 shrink-0">{f.label}</span>
                <div className="h-3 flex-1 overflow-hidden rounded-full" style={{ background: "var(--surface-2)" }}>
                  <div className="h-full rounded-full" style={{
                    width: `${f.occupancyPct}%`,
                    background: f.occupancyPct > 85 ? "var(--amber)" : "var(--accent)",
                  }} />
                </div>
                <span className="tnum w-10 text-right font-semibold">{f.occupancyPct}%</span>
              </div>
            ))}
          </div>
          {overstays.length > 0 && (
            <div className="mt-4 rounded-xl p-3 text-sm" style={{ background: "var(--amber-soft)", color: "var(--amber)" }}>
              <strong>Overstay (12h+):</strong>{" "}
              {overstays.map((s) => `${s.plate} · ${s.bayCode} · ${s.hoursParked}h`).join("  |  ")}
            </div>
          )}
        </Card>
      </div>
      {state.user.role === "admin" && (
      <Card>
        <h2 className="font-display mb-3 flex items-center gap-2 text-lg font-bold">
          <ClipboardList size={19} /> Audit log — {state.currentSite.name}
        </h2>
        {state.audit.length === 0
          ? <p className="text-sm" style={{ color: "var(--dim)" }}>No recorded actions yet.</p>
          : (
            <ul className="divide-y text-sm" style={{ borderColor: "var(--line)" }}>
              {state.audit.slice(0, 30).map((a) => (
                <li key={a.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                  <span><strong>{a.action}</strong> · {a.detail}
                    <span style={{ color: "var(--dim)" }}> — {a.actorName}</span></span>
                  <span className="tnum text-xs" style={{ color: "var(--dim)" }}>{fmtTime(a.at)}</span>
                </li>
              ))}
            </ul>
          )}
      </Card>
      )}
    </div>
  );
}

function TariffView({ state, t, token }: { state: State; t: Dict; token: string }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState(state.tariff);
  const [upiVpa, setUpiVpa] = useState(state.upiVpa);
  const [error, setError] = useState(""); const [done, setDone] = useState("");
  useEffect(() => { setForm(state.tariff); }, [state.tariff, state.currentSite.id]);
  useEffect(() => { setUpiVpa(state.upiVpa); }, [state.upiVpa, state.currentSite.id]);
  const saveUpi = useMutation({
    mutationFn: () => api.saveUpiVpa({ token, upiVpa: upiVpa.trim(), siteId: state.currentSite.id }),
    onSuccess: () => { setDone("UPI merchant ID saved for this site."); setError(""); queryClient.invalidateQueries({ queryKey: ["state"] }); },
    onError: (e) => setError(errMsg(e)),
  });
  const save = useMutation({
    mutationFn: () => api.saveTariff({ token, tariff: form, siteId: state.currentSite.id }),
    onSuccess: () => { setDone("Tariff saved for this site."); setError(""); queryClient.invalidateQueries({ queryKey: ["state"] }); },
    onError: (e) => setError(errMsg(e)),
  });
  const num = (key: keyof typeof form) => ({
    value: form[key],
    onChange: (e: { target: { value: string } }) =>
      setForm({ ...form, [key]: Math.max(0, Number(e.target.value) || 0) }),
  });
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <h2 className="font-display mb-1 flex items-center gap-2 text-lg font-bold">
          <Settings2 size={19} /> {t.tariff} — {state.currentSite.name}
        </h2>
        <p className="mb-4 text-xs" style={{ color: "var(--dim)" }}>
          Tiered hourly billing with a daily cap. Bay-type multipliers: compact 0.8×, EV 1.1×,
          accessible 0.5×, premium 1.6×.
        </p>
        <form className="grid grid-cols-2 gap-3" onSubmit={(e: FormEvent) => { e.preventDefault(); save.mutate(); }}>
          <div><label htmlFor="tar-grace">Grace period (minutes)</label>
            <input id="tar-grace" {...FIELDS.saveTariff.tariff.graceMinutes} type="number" {...num("graceMinutes")} /></div>
          <div><label htmlFor="tar-first-hours">First tier (hours)</label>
            <input id="tar-first-hours" {...FIELDS.saveTariff.tariff.firstHours} type="number" {...num("firstHours")} /></div>
          <div><label htmlFor="tar-first-rate">First tier rate (₹/hour)</label>
            <input id="tar-first-rate" {...FIELDS.saveTariff.tariff.firstRate} type="number" {...num("firstRate")} /></div>
          <div><label htmlFor="tar-next-rate">After that (₹/hour)</label>
            <input id="tar-next-rate" {...FIELDS.saveTariff.tariff.nextRate} type="number" {...num("nextRate")} /></div>
          <div><label htmlFor="tar-cap">Daily cap (₹)</label>
            <input id="tar-cap" {...FIELDS.saveTariff.tariff.dailyCap} type="number" {...num("dailyCap")} /></div>
          <div><label htmlFor="tar-lost">Lost-ticket fee (₹)</label>
            <input id="tar-lost" {...FIELDS.saveTariff.tariff.lostTicketFee} type="number" {...num("lostTicketFee")} /></div>
          <div className="col-span-2"><Btn type="submit" disabled={save.isPending}>{t.save}</Btn></div>
        </form>
        <form className="mt-5 space-y-3 border-t pt-4" style={{ borderColor: "var(--line)" }}
          onSubmit={(e: FormEvent) => { e.preventDefault(); saveUpi.mutate(); }}>
          <div>
            <label htmlFor="tar-upi">UPI merchant ID (for quick-pay QR)</label>
            <input {...FIELDS.saveUpiVpa.upiVpa} id="tar-upi" value={upiVpa}
              onChange={(e) => setUpiVpa(e.target.value)} placeholder="mallname@okhdfcbank" />
          </div>
          <Btn type="submit" variant="ghost" disabled={saveUpi.isPending}>{t.save}</Btn>
        </form>
        <div className="mt-3 space-y-2"><Notice text={done} tone="ok" /><Notice text={error} /></div>
      </Card>
      <Card>
        <h2 className="font-display mb-4 text-lg font-bold">{t.estimate}</h2>
        <Estimator t={t} siteId={state.currentSite.id} />
      </Card>
    </div>
  );
}

function MyParking({ state, t, token, go }: { state: State; t: Dict; token: string; go: (v: View) => void }) {
  return (
    <div className="space-y-4">
      <Card>
        <h2 className="font-display mb-3 flex items-center gap-2 text-lg font-bold">
          <QrCode size={19} /> {t.activeNow}
        </h2>
        {state.sessions.length === 0 ? (
          <div className="space-y-3">
            <p className="text-sm" style={{ color: "var(--dim)" }}>{t.noActive}</p>
            <div className="flex flex-wrap gap-2">
              <Btn onClick={() => go("reserve")}>{t.book}</Btn>
              <Btn variant="ghost" onClick={() => go("quickpay")}>{t.quickPay}</Btn>
            </div>
          </div>
        ) : state.sessions.map((s) => (
          <div key={s.id} className="space-y-3">
            <TicketCard ticket={s} t={t} />
            {s.overstay && (
              <Notice text={`Parked for ${s.hoursParked} hours — daily cap applies at exit.`} />
            )}
          </div>
        ))}
      </Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <h2 className="font-display mb-3 text-lg font-bold">{t.quickPay}</h2>
          <QuickPay t={t} token={token} />
        </Card>
        <Card>
          <h2 className="font-display mb-3 text-lg font-bold">{t.estimate}</h2>
          <Estimator t={t} />
        </Card>
      </div>
      <Card>
        <h2 className="font-display mb-3 text-lg font-bold">{t.history}</h2>
        {state.history.length === 0
          ? <p className="text-sm" style={{ color: "var(--dim)" }}>No completed visits yet.</p>
          : (
            <ul className="divide-y text-sm" style={{ borderColor: "var(--line)" }}>
              {state.history.map((s) => (
                <li key={s.id} className="flex flex-wrap justify-between gap-2 py-2.5">
                  <span className="tnum font-semibold">{s.plate}</span>
                  <span className="tnum" style={{ color: "var(--dim)" }}>{fmtTime(s.entryAt)}</span>
                  <span className="tnum">{s.bayCode}</span>
                  <span className="tnum font-semibold">{s.amount !== null ? inr(s.amount) : "—"} {s.paymentMethod ?? ""}</span>
                </li>
              ))}
            </ul>
          )}
      </Card>
    </div>
  );
}

function Login({ t, lang, setLang, theme, setTheme, onAuth }: {
  t: Dict; lang: Lang; setLang: (l: Lang) => void;
  theme: string; setTheme: (v: string) => void;
  onAuth: (token: string) => void;
}) {
  const boot = useQuery({ queryKey: ["bootstrap"], queryFn: () => api.bootstrap({}) });
  const [mode, setMode] = useState<"login" | "signup" | "quickpay">("login");
  const [name, setName] = useState(""); const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [siteId, setSiteId] = useState(1);
  const [error, setError] = useState("");
  const [pendingToken, setPendingToken] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const pwToggle = (
    <button type="button" aria-label={showPassword ? "Hide password" : "Show password"}
      onClick={() => setShowPassword(!showPassword)}
      className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full p-1.5"
      style={{ color: "var(--dim)" }}>
      {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
    </button>
  );
  const login = useMutation({
    mutationFn: () => api.login({ email: email.trim(), password }),
    onSuccess: (r) => {
      if (r.mustChangePassword) { setPendingToken(r.token); setError(""); }
      else onAuth(r.token);
    },
    onError: (e) => setError(errMsg(e)),
  });
  const changePassword = useMutation({
    mutationFn: () => api.changePassword({
      token: pendingToken, currentPassword: password, newPassword,
    }),
    onSuccess: () => onAuth(pendingToken),
    onError: (e) => setError(errMsg(e)),
  });
  const signup = useMutation({
    mutationFn: () => api.signupCustomer({ name, email: email.trim(), password, siteId }),
    onSuccess: (r) => onAuth(r.token),
    onError: (e) => setError(errMsg(e)),
  });
  const setup = useMutation({
    mutationFn: () => api.setupAdmin({ name, email: email.trim(), password }),
    onSuccess: (r) => onAuth(r.token),
    onError: (e) => setError(errMsg(e)),
  });
  const needsSetup = boot.data?.needsSetup === true;
  const sites = boot.data?.sites ?? [];
  const motif = useMemo(() => Array.from({ length: 48 }, (_, i) => i), []);
  return (
    <div className="mx-auto grid min-h-screen w-full max-w-6xl lg:grid-cols-[1.05fr_1fr]">
      <div className="relative hidden flex-col justify-between p-10 lg:flex"
        style={{ background: "var(--ink)", color: "var(--bg)" }}>
        <p className="font-display text-3xl font-extrabold tracking-tight">ParkOS</p>
        <div aria-hidden="true" className="grid grid-cols-8 gap-1.5">
          {motif.map((i) => (
            <div key={i} className="flex h-11 items-center justify-center rounded-md border text-[10px] font-bold"
              style={{
                borderColor: "rgba(255,255,255,0.22)",
                background: i % 5 === 0 ? "var(--accent)" : i % 7 === 0 ? "rgba(245,176,76,0.85)" : "transparent",
                color: i % 5 === 0 || i % 7 === 0 ? "#fff" : "rgba(255,255,255,0.55)",
              }}>
              {`G-A${String(i + 1).padStart(2, "0")}`}
            </div>
          ))}
        </div>
      </div>

      <div className="flex flex-col px-5 pb-10 pt-safe sm:px-8">
        <div className="flex items-center justify-between py-4">
          <p className="font-display text-xl font-extrabold lg:hidden">ParkOS</p>
          <span className="hidden lg:block" />
          <div className="flex items-center gap-2">
            <button aria-label="Switch language" onClick={() => setLang(lang === "en" ? "hi" : "en")}
              className="rounded-full px-3.5 py-2 text-sm font-semibold"
              style={{ background: "var(--surface)", border: "1px solid var(--line)" }}>
              {lang === "en" ? "हिंदी" : "English"}
            </button>
            <button aria-label="Toggle dark mode" onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
              className="rounded-full p-2.5"
              style={{ background: "var(--surface)", border: "1px solid var(--line)" }}>
              {theme === "dark" ? <Sun size={17} /> : <Moon size={17} />}
            </button>
          </div>
        </div>

        <div className="mx-auto w-full max-w-md flex-1">
          <h1 className="font-display mb-5 text-[26px] font-bold leading-tight">
            {pendingToken ? "Set a new password" : needsSetup ? "Set up ParkOS" : mode === "quickpay" ? t.quickPay : mode === "signup" ? t.signUp : t.signIn}
          </h1>

          {pendingToken ? (
            <form className="space-y-3" onSubmit={(e: FormEvent) => {
              e.preventDefault();
              if (newPassword.length < 8) { setError("Password must be at least 8 characters."); return; }
              if (newPassword === password) { setError("Choose a password different from the current one."); return; }
              if (newPassword !== confirmPassword) { setError("New passwords do not match."); return; }
              setError("");
              changePassword.mutate();
            }}>
              <p className="text-sm" style={{ color: "var(--dim)" }}>
                For security, set a new password before continuing. Your account and
                everything in it stays exactly as it is.
              </p>
              <div><label htmlFor="change-current">Current password</label>
                <div className="relative">
                  <input {...FIELDS.changePassword.currentPassword} id="change-current"
                    type={showPassword ? "text" : "password"} style={{ paddingRight: 40 }}
                    autoComplete="current-password" autoCapitalize="none" autoCorrect="off" spellCheck={false}
                    value={password} onChange={(e) => setPassword(e.target.value)} />
                  {pwToggle}
                </div></div>
              <div><label htmlFor="change-new">New password</label>
                <input {...FIELDS.changePassword.newPassword} id="change-new"
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password" autoCapitalize="none" autoCorrect="off" spellCheck={false}
                  value={newPassword} onChange={(e) => setNewPassword(e.target.value)} /></div>
              <div><label htmlFor="change-confirm">Confirm new password</label>
                <input id="change-confirm" type={showPassword ? "text" : "password"}
                  autoComplete="new-password" autoCapitalize="none" autoCorrect="off" spellCheck={false}
                  value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} /></div>
              <Notice text={error} />
              <Btn type="submit" disabled={changePassword.isPending}>
                <KeyRound size={16} />
                {changePassword.isPending ? "Please wait…" : "Set new password"}
              </Btn>
            </form>
          ) : needsSetup ? (
            <form className="space-y-3" onSubmit={(e: FormEvent) => {
              e.preventDefault();
              if (name.trim().length < 2) { setError("Enter your full name."); return; }
              if (!email.includes("@")) { setError("Enter a valid email."); return; }
              if (password.length < 8) { setError("Password must be at least 8 characters."); return; }
              setError("");
              setup.mutate();
            }}>
              <p className="text-sm" style={{ color: "var(--dim)" }}>
                Create the admin account for this installation.
              </p>
              <div><label htmlFor="setup-name">{t.name}</label>
                <input {...FIELDS.setupAdmin.name} id="setup-name" autoComplete="name" value={name}
                  onChange={(e) => setName(e.target.value)} /></div>
              <div><label htmlFor="setup-email">{t.email}</label>
                <input {...FIELDS.setupAdmin.email} id="setup-email" type="email" autoComplete="email" value={email}
                  onChange={(e) => setEmail(e.target.value)} /></div>
              <div><label htmlFor="setup-pass">{t.password}</label>
                <input {...FIELDS.setupAdmin.password} id="setup-pass" type="password"
                  autoComplete="new-password" value={password}
                  onChange={(e) => setPassword(e.target.value)} /></div>
              <Notice text={error} />
              <Btn type="submit" disabled={setup.isPending}>
                <KeyRound size={16} />
                {setup.isPending ? "Please wait…" : "Create admin account"}
              </Btn>
            </form>
          ) : mode !== "quickpay" && (
            <>
              <form className="space-y-3" onSubmit={(e: FormEvent) => {
                e.preventDefault();
                if (mode === "signup" && name.trim().length < 2) { setError("Enter your full name."); return; }
                if (!email.includes("@")) { setError("Enter a valid email."); return; }
                if (password.length < (mode === "signup" ? 8 : 1)) {
                  setError(mode === "signup" ? "Password must be at least 8 characters." : "Enter your password.");
                  return;
                }
                setError("");
                if (mode === "signup") signup.mutate(); else login.mutate();
              }}>
                {mode === "signup" && (
                  <>
                    <div><label htmlFor="login-name">{t.name}</label>
                      <input {...FIELDS.signupCustomer.name} id="login-name" autoComplete="name" value={name}
                        onChange={(e) => setName(e.target.value)} /></div>
                    <div>
                      <label htmlFor="login-site">Mall</label>
                      <select id="login-site" value={siteId} onChange={(e) => setSiteId(Number(e.target.value))}>
                        {sites.map((x) => <option key={x.id} value={x.id}>{x.name}, {x.city}</option>)}
                      </select>
                    </div>
                  </>
                )}
                <div><label htmlFor="login-email">{t.email}</label>
                  <input {...FIELDS.login.email} id="login-email" type="email" autoComplete="email"
                    autoCapitalize="none" autoCorrect="off" spellCheck={false} inputMode="email"
                    value={email} onChange={(e) => setEmail(e.target.value)} /></div>
                <div><label htmlFor="login-pass">{t.password}</label>
                  <div className="relative">
                    <input {...FIELDS.login.password} id="login-pass"
                      type={showPassword ? "text" : "password"} style={{ paddingRight: 40 }}
                      autoComplete={mode === "signup" ? "new-password" : "current-password"}
                      autoCapitalize="none" autoCorrect="off" spellCheck={false}
                      value={password} onChange={(e) => setPassword(e.target.value)} />
                    {pwToggle}
                  </div></div>
                <Notice text={error} />
                <Btn type="submit" disabled={login.isPending || signup.isPending}>
                  <KeyRound size={16} />
                  {login.isPending || signup.isPending ? "Please wait…" : mode === "signup" ? t.signUp : t.signIn}
                </Btn>
              </form>
              <p className="mt-4 text-sm" style={{ color: "var(--dim)" }}>
                {mode === "signup" ? t.haveAccount : t.newCustomer}{" "}
                <button className="font-semibold underline" style={{ color: "var(--accent)" }}
                  aria-label={mode === "signup" ? t.signIn : t.signUp}
                  onClick={() => { setMode(mode === "signup" ? "login" : "signup"); setError(""); }}>
                  {mode === "signup" ? t.signIn : t.signUp}
                </button>
              </p>
            </>
          )}

          {!pendingToken && mode === "quickpay" && (
            <div className="space-y-5">
              <Card><QuickPay t={t} /></Card>
              <Card>
                <h2 className="font-display mb-3 text-base font-bold">{t.estimate}</h2>
                <Estimator t={t} />
              </Card>
            </div>
          )}

          {!needsSetup && !pendingToken && (
          <button className="mt-6 inline-flex items-center gap-1.5 text-sm font-semibold"
            style={{ color: "var(--accent)" }}
            aria-label={mode === "quickpay" ? t.signIn : t.quickPay}
            onClick={() => { setMode(mode === "quickpay" ? "login" : "quickpay"); setError(""); }}>
            {mode === "quickpay" ? t.signIn : t.quickPay}
            <ChevronRight size={15} />
          </button>
          )}
        </div>
      </div>
    </div>
  );
}

const NAV: { view: View; icon: typeof LayoutGrid; roles: Role[] }[] = [
  { view: "overview", icon: LayoutGrid, roles: ["admin", "manager", "valet", "customer"] },
  { view: "my", icon: QrCode, roles: ["customer"] },
  { view: "gate", icon: ScanLine, roles: ["admin", "manager", "valet"] },
  { view: "reserve", icon: CalendarClock, roles: ["admin", "manager", "valet", "customer"] },
  { view: "valet", icon: BellRing, roles: ["admin", "manager", "valet", "customer"] },
  { view: "quickpay", icon: Wallet, roles: ["customer"] },
  { view: "staff", icon: Users, roles: ["admin", "manager"] },
  { view: "insights", icon: BarChart3, roles: ["admin", "manager"] },
  { view: "tariff", icon: Settings2, roles: ["admin", "manager"] },
];

export function App() {
  const queryClient = useQueryClient();
  const [token, setToken] = useState(() => localStorage.getItem("parkos-token") ?? "");
  const [lang, setLangState] = useState<Lang>(() => (localStorage.getItem("parkos-lang") as Lang) || "en");
  const [theme, setThemeState] = useState(() =>
    localStorage.getItem("parkos-theme") ||
    (window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light"));
  const [view, setView] = useState<View>("overview");
  const [siteId, setSiteId] = useState<number | undefined>(undefined);
  const [online, setOnline] = useState(navigator.onLine);
  const [queue, setQueue] = useState<QueueItem[]>(loadQueue);
  const [syncNote, setSyncNote] = useState("");
  const t = T[lang] as Dict;

  const setLang = (l: Lang) => { setLangState(l); localStorage.setItem("parkos-lang", l); };
  const setTheme = (v: string) => { setThemeState(v); localStorage.setItem("parkos-theme", v); };

  const state = useQuery({
    queryKey: ["state", token, siteId],
    queryFn: () => api.getState({ token, ...(siteId ? { siteId } : {}) }),
    enabled: !!token,
    refetchInterval: 20000,
    retry: 1,
  });

  useEffect(() => {
    if (state.error && token) {
      localStorage.removeItem("parkos-token");
      setToken("");
    }
  }, [state.error, token]);

  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => { window.removeEventListener("online", on); window.removeEventListener("offline", off); };
  }, []);

  const syncingRef = useRef(false);
  const syncQueue = async (items: QueueItem[]) => {
    if (!token || items.length === 0 || syncingRef.current) return;
    syncingRef.current = true;
    try { await syncQueueInner(items); } finally { syncingRef.current = false; }
  };
  const syncQueueInner = async (items: QueueItem[]) => {
    const remaining: QueueItem[] = [];
    let synced = 0;
    for (const item of items) {
      try {
        await api.gateEntry({ token, ...item.payload });
        synced += 1;
      } catch (e) {
        remaining.push({ ...item, error: errMsg(e) });
      }
    }
    saveQueue(remaining);
    setQueue(remaining);
    if (synced > 0) {
      setSyncNote(`Synced ${synced} queued gate ${synced === 1 ? "entry" : "entries"}.`);
      queryClient.invalidateQueries({ queryKey: ["state"] });
    }
  };

  useEffect(() => {
    if (online && token && queue.length > 0) { void syncQueue(queue); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [online, token]);

  const logout = useMutation({
    mutationFn: () => api.logout({ token }),
    onSettled: () => {
      localStorage.removeItem("parkos-token");
      setToken(""); setView("overview"); setSiteId(undefined);
      queryClient.clear();
    },
  });

  const addToQueue = (item: QueueItem) => {
    const next = [...loadQueue(), item];
    saveQueue(next);
    setQueue(next);
  };
  const discardQueued = (id: string) => {
    const next = loadQueue().filter((q) => q.id !== id);
    saveQueue(next);
    setQueue(next);
  };

  if (!token) {
    return (
      <div className="parkos" data-theme={theme}>
        <SafeAreaTopScrim backgroundColor="var(--bg)" />
        <Login t={t} lang={lang} setLang={setLang} theme={theme} setTheme={setTheme}
          onAuth={(tk) => { localStorage.setItem("parkos-token", tk); setToken(tk); }} />
      </div>
    );
  }

  const data = state.data;
  const role = data?.user.role;
  const navItems = NAV.filter((n) => role && n.roles.includes(role));
  const activeView = navItems.some((n) => n.view === view) ? view : (role === "customer" ? "my" : "overview");
  const navLabel = (v: View) => v === "overview" ? t.overview
    : v === "quickpay" ? t.quickPay : t[v as keyof Dict] ?? v;

  return (
    <div className="parkos min-h-screen" data-theme={theme}>
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      <div className="mx-auto flex w-full max-w-7xl">
        <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r p-4 lg:flex"
          style={{ borderColor: "var(--line)", background: "var(--surface)" }}>
          <p className="font-display px-2 text-[22px] font-extrabold">ParkOS</p>
          <p className="mb-5 px-2 text-xs" style={{ color: "var(--dim)" }}>{data?.currentSite.name ?? "…"}</p>
          <nav className="space-y-1" aria-label="Main">
            {navItems.map((n) => (
              <button key={n.view} aria-label={navLabel(n.view)} aria-current={activeView === n.view}
                onClick={() => setView(n.view)}
                className="flex w-full items-center gap-3 rounded-[10px] px-3 py-2.5 text-sm font-semibold"
                style={activeView === n.view
                  ? { background: "var(--accent-soft)", color: "var(--accent)" }
                  : { color: "var(--dim)" }}>
                <n.icon size={18} /> {navLabel(n.view)}
              </button>
            ))}
          </nav>
          <div className="mt-auto space-y-2 px-2 text-xs" style={{ color: "var(--dim)" }}>
            <p className="flex items-center gap-1.5">
              <span className="inline-block h-2 w-2 rounded-full"
                style={{ background: online ? "var(--accent)" : "var(--amber)" }} />
              {online ? "Online" : "Offline — entries will queue"}
              {queue.length > 0 && ` · ${queue.length} queued`}
            </p>
            <p className="capitalize">{data?.user.name} · {role}</p>
          </div>
        </aside>

        <main className="min-w-0 flex-1 px-4 pb-28 pt-4 sm:px-6 lg:pb-10">
          <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="font-display text-[22px] font-bold leading-tight">
                {data ? navLabel(activeView) : "ParkOS"}
              </h1>
              <p className="text-xs capitalize" style={{ color: "var(--dim)" }}>
                {data ? `${data.currentSite.name}, ${data.currentSite.city} · ${data.user.name} (${role})` : "Loading…"}
                {!online && " · Offline"}
                {queue.length > 0 && ` · ${queue.length} entry queued`}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {data && data.sites.length > 1 && (
                <select aria-label="Switch site" value={data.currentSite.id}
                  onChange={(e) => setSiteId(Number(e.target.value))}
                  style={{ width: "auto" }}>
                  {data.sites.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </select>
              )}
              <button aria-label="Switch language" onClick={() => setLang(lang === "en" ? "hi" : "en")}
                className="rounded-full px-3.5 py-2 text-sm font-semibold"
                style={{ background: "var(--surface)", border: "1px solid var(--line)" }}>
                {lang === "en" ? "हिंदी" : "English"}
              </button>
              <button aria-label="Toggle dark mode" onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
                className="rounded-full p-2.5"
                style={{ background: "var(--surface)", border: "1px solid var(--line)" }}>
                {theme === "dark" ? <Sun size={17} /> : <Moon size={17} />}
              </button>
              <button aria-label={t.signOut} onClick={() => logout.mutate()}
                className="rounded-full p-2.5"
                style={{ background: "var(--surface)", border: "1px solid var(--line)" }}>
                <LogOut size={17} />
              </button>
            </div>
          </header>

          {syncNote && (
            <div className="mb-4 flex items-center justify-between gap-3">
              <Notice text={syncNote} tone="ok" />
              <Btn variant="ghost" ariaLabel="Dismiss sync note" onClick={() => setSyncNote("")}>
                <X size={15} />
              </Btn>
            </div>
          )}

          {state.isPending ? (
            <div className="space-y-3" aria-label="Loading">
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                {[0, 1, 2, 3].map((i) => <div key={i} className="skeleton h-24" />)}
              </div>
              <div className="skeleton h-72" />
            </div>
          ) : !data ? (
            <Card>
              <p className="text-sm">Could not load your portal.</p>
              <div className="mt-3"><Btn onClick={() => state.refetch()}>Retry</Btn></div>
            </Card>
          ) : (
            <>
              {activeView === "overview" && <Overview state={data} t={t} token={token} />}
              {activeView === "gate" && (
                <Gate state={data} t={t} token={token} queue={queue}
                  onQueue={addToQueue} onDiscardQueued={discardQueued}
                  onSync={() => void syncQueue(queue)} online={online} />
              )}
              {activeView === "reserve" && <Reserve state={data} t={t} token={token} />}
              {activeView === "valet" && <Valet state={data} t={t} token={token} />}
              {activeView === "staff" && (
                <div className="space-y-4">
                  <Staff state={data} t={t} token={token} />
                  {role === "admin" && <SiteAdmin state={data} token={token} onCreated={(id) => setSiteId(id)} />}
                </div>
              )}
              {activeView === "insights" && <Insights state={data} t={t} />}
              {activeView === "tariff" && <TariffView state={data} t={t} token={token} />}
              {activeView === "my" && <MyParking state={data} t={t} token={token} go={setView} />}
              {activeView === "quickpay" && (
                <div className="grid gap-4 lg:grid-cols-2">
                  <Card><h2 className="font-display mb-3 text-lg font-bold">{t.quickPay}</h2>
                    <QuickPay t={t} token={token} /></Card>
                  <Card><h2 className="font-display mb-3 text-lg font-bold">{t.estimate}</h2>
                    <Estimator t={t} /></Card>
                </div>
              )}
            </>
          )}
        </main>
      </div>

      <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-20 border-t pb-safe lg:hidden"
        style={{ background: "var(--surface)", borderColor: "var(--line)" }}>
        <div className="mx-auto flex max-w-xl items-stretch justify-around overflow-x-auto px-1">
          {navItems.map((n) => (
            <button key={n.view} aria-label={navLabel(n.view)} aria-current={activeView === n.view}
              onClick={() => setView(n.view)}
              className="flex min-w-[52px] flex-col items-center gap-0.5 px-1 py-2 text-[10px] font-semibold leading-tight"
              style={{ color: activeView === n.view ? "var(--accent)" : "var(--dim)" }}>
              <n.icon size={20} />
              {navLabel(n.view)}
            </button>
          ))}
        </div>
      </nav>
    </div>
  );
}

function SiteAdmin({ state, token, onCreated }: {
  state: State; token: string; onCreated: (id: number) => void;
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(""); const [city, setCity] = useState("");
  const [floors, setFloors] = useState(2); const [baysPerFloor, setBaysPerFloor] = useState(60);
  const [error, setError] = useState(""); const [done, setDone] = useState("");
  const create = useMutation({
    mutationFn: () => api.createSite({ token, name, city, floors, baysPerFloor }),
    onSuccess: (r) => {
      setDone(`Created ${r.name} with ${r.bays} bays.`);
      setName(""); setCity(""); setError("");
      queryClient.invalidateQueries({ queryKey: ["state"] });
      onCreated(r.id);
    },
    onError: (e) => setError(errMsg(e)),
  });
  return (
    <Card>
      <h2 className="font-display mb-1 flex items-center gap-2 text-lg font-bold">
        <ShieldCheck size={19} /> Sites ({state.sites.length})
      </h2>
      <p className="mb-4 text-xs" style={{ color: "var(--dim)" }}>
        {state.sites.map((x) => `${x.name}, ${x.city}`).join("  ·  ")}
      </p>
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e: FormEvent) => {
        e.preventDefault();
        if (name.trim().length < 3) { setError("Enter the mall/site name."); return; }
        if (city.trim().length < 2) { setError("Enter the city."); return; }
        create.mutate();
      }}>
        <div><label htmlFor="site-name">New site name</label>
          <input {...FIELDS.createSite.name} id="site-name" value={name} onChange={(e) => setName(e.target.value)}
            placeholder="ParkOS Mall — Powai" /></div>
        <div><label htmlFor="site-city">City</label>
          <input {...FIELDS.createSite.city} id="site-city" value={city} onChange={(e) => setCity(e.target.value)} placeholder="Mumbai" /></div>
        <div><label htmlFor="site-floors">Floors</label>
          <input {...FIELDS.createSite.floors} id="site-floors" type="number" value={floors}
            onChange={(e) => setFloors(Number(e.target.value) || 1)} /></div>
        <div><label htmlFor="site-bays">Bays per floor</label>
          <input {...FIELDS.createSite.baysPerFloor} id="site-bays" type="number" value={baysPerFloor}
            onChange={(e) => setBaysPerFloor(Number(e.target.value) || 10)} /></div>
        <div className="sm:col-span-2">
          <Btn type="submit" disabled={create.isPending}><Plus size={16} /> Add site</Btn>
        </div>
      </form>
      <div className="mt-3 space-y-2"><Notice text={done} tone="ok" /><Notice text={error} /></div>
    </Card>
  );
}
