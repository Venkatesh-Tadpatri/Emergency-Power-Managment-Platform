import { useAuth } from "../auth/LocalAuth";
import { useEffect, useState } from "react";

const features = [
  ["◉", "Live Monitoring", "See the real-time status of generators, ATS units, and power systems.", "View live status", "blue"],
  ["♧", "Smart Alerts", "Receive instant notifications for faults, tests, and critical events.", "Manage alerts", "red"],
  ["◇", "One-Line Diagrams", "Interactive Normal and Emergency one-lines with live equipment status.", "See one-lines", "purple"],
  ["▣", "Compliance Reports", "Keep NFPA 110 compliance and automated reporting on track.", "Explore reports", "green"],
  ["□", "Test Management", "Schedule and track generator and ATS test activities.", "View calendar", "orange"],
  ["◔", "Trending & Analytics", "Chart any tag over any range and turn trends into clear decisions.", "Explore trending", "cyan"],
];

const featureDetails = {
  "Live Monitoring": "See generator, ATS, fuel, and utility status in real time across every location.",
  "Smart Alerts": "Configure which points alarm, their severity and delay, and route notifications to the on-call team.",
  "One-Line Diagrams": "Build Normal and Emergency one-lines in a guided wizard and watch power flow through them live.",
  "Compliance Reports": "Create audit-ready NFPA 110 records and recurring reports with a complete activity history.",
  "Test Management": "Plan scheduled tests, track completion, and keep every generator and ATS inspection on time.",
  "Trending & Analytics": "Query load, voltage, fuel and engine data for any generator or ATS over any date range.",
};

features.forEach((feature) => {
  feature[2] = featureDetails[feature[1]] ?? feature[2];
});

export function Landing() {
  const auth = useAuth();
  const [signInError, setSignInError] = useState("");
  const [isSigningIn, setIsSigningIn] = useState(false);

  // Sign-in is CPC's own login page (email + password).
  const signIn = () => {
    if (isSigningIn) return;
    setIsSigningIn(true);
    setSignInError("");
    auth.signinRedirect().catch(() => {
      setSignInError("The sign-in page could not be opened. Please try again.");
      setIsSigningIn(false);
    });
  };

  useEffect(() => {
    document.body.classList.add("marketing-mode");
    return () => document.body.classList.remove("marketing-mode");
  }, []);

  return (
    <main className="marketing-page">
      <section className="marketing-hero">
        <nav className="marketing-nav">
          <a className="marketing-brand" href="#top" aria-label="CPC home"><img className="marketing-logo" src="/images/cpc-logo.png" alt="CPC" /><span><strong>CPC</strong><small>Critical Infrastructure. Managed.</small></span></a>
          <div className="marketing-links"><a href="#platform">Platform</a><a href="#solutions">Solutions</a><a href="#mobile">Mobile app</a><a href="#resources">Resources</a></div>
          <div className="marketing-actions"><button className="marketing-signin" onClick={signIn} disabled={isSigningIn}>{isSigningIn ? "Opening sign in..." : "Sign in"}</button></div>
        </nav>
        {signInError && <div className="signin-error" role="alert">{signInError}</div>}
        <div className="marketing-hero-image" />
        <div className="marketing-hero-copy" id="top">
          <p className="marketing-kicker">Critical Power Command</p>
          <h1>Power Continuity.<br />Complete <span>Confidence.</span></h1>
          <p className="marketing-lede">Real-time monitoring, compliance reporting, and intelligent alerts for generators and transfer switches across every facility you manage — from a single sign-in.</p>
          <div className="marketing-cta"><a className="cta-primary" href="#platform">Explore platform <span>→</span></a><button className="cta-ghost" onClick={signIn}>Request a demo <span>↗</span></button></div>
          <div className="marketing-proof"><Proof value="99.8%" label="Fleet uptime" /><Proof value="NFPA 110" label="Compliant" /><Proof value="24/7" label="Monitoring" /><Proof value="Multi-site" label="Fleet view" /></div>
        </div>
        <div className="hero-live-card hero-card-generator"><span className="pulse">⌁</span><div><b>GEN-01</b><em>Running</em><small>72% load · 360 kW</small></div></div>
        <div className="hero-live-card hero-card-grid"><span>⚡</span><div><b>Utility</b><em>Online</em><small>480 V · 60.0 Hz</small></div></div>
        <div className="hero-live-card hero-card-ats"><span>↕</span><div><b>ATS-01</b><em>On Normal</em><small>Emergency source ready</small></div></div>
      </section>

      <section className="marketing-section feature-section" id="solutions">
        <p className="section-kicker">Powering reliability</p><h2>Everything you need in one platform</h2>
        <div className="feature-grid">{features.map(([icon, title, text, link, accent]) => <article className={`feature-card feature-${accent}`} key={title}><span className="feature-icon">{icon}</span><h3>{title}</h3><p>{text}</p><a href="#platform">{link} →</a></article>)}</div>
      </section>

      <section className="marketing-section visibility-section" id="platform">
        <div className="visibility-copy"><p className="section-kicker">Unified visibility</p><h2>Monitor every site.<br />Anytime, anywhere.</h2><p>Get a centralized view of all your systems with powerful dashboards, interactive maps, and real-time insights.</p><ul><li>One status banner per site, worst status first</li><li>Interactive site maps and one-line diagrams</li><li>Drill-down into every generator and ATS faceplate</li><li>Historical trending for every telemetry tag</li></ul><button className="cta-primary" onClick={signIn}>Explore dashboard <span>→</span></button></div>
        <DashboardPreview />
      </section>

      <section className="mobile-section" id="mobile"><div className="appshot-phones"><PhoneDashboard /><PhoneGenerator /></div><div className="mobile-copy"><p className="section-kicker">Mobile app</p><h2>Power in your pocket</h2><p>Stay connected to CPC wherever you are. Monitor systems, receive alerts, and manage operations on the go.</p><div className="store-row"><span> <b>App Store</b></span><span>▶ <b>Google Play</b></span></div></div></section>

      <section className="quote-section"><p className="section-kicker">Trusted by facility managers worldwide</p><blockquote>“CPC has transformed the way we manage our critical power systems. The visibility, alerts, and reporting help us stay compliant and prepared — always.”</blockquote><p className="quote-name">Tadzi Radecki <span>Facilities Manager, Solution 61</span></p></section>

      <footer className="marketing-footer" id="resources"><div className="footer-brand"><a className="marketing-brand" href="#top"><img className="marketing-logo" src="/images/cpc-logo.png" alt="CPC" /><span><strong>CPC</strong><small>Critical Infrastructure. Managed.</small></span></a><p>The most advanced platform for monitoring and managing generators, ATS, and critical power systems.</p></div><div><b>Solutions</b><a href="#platform">Generator monitoring</a><a href="#platform">ATS management</a><a href="#platform">Alert management</a></div><div><b>Products</b><a href="#platform">Platform overview</a><a href="#mobile">Mobile app</a><a href="#platform">Integrations</a></div><div><b>Company</b><a href="#top">About us</a><a href="#top">Careers</a><a href="#top">Contact us</a></div><div className="footer-newsletter"><b>Newsletter</b><p>Stay updated with the latest features and insights.</p><button onClick={signIn}>Sign in to get started →</button></div><small className="copyright">© 2026 CPC — Critical Infrastructure. Managed. All rights reserved.</small></footer>
    </main>
  );
}

function Proof({ value, label }) { return <div><b>{value}</b><span>{label}</span></div>; }

/* ---- Product previews: built to mirror the real CPC web app and mobile app screens (dark theme,
   same navigation, status banner, totals and faceplates), filled with sample data. ---- */

const SITES = [
  { name: "Riverside Campus", tone: "normal", status: "Normal", systems: 4, gens: "3/3 ready", ats: "4 on Normal" },
  { name: "North Tower", tone: "test", status: "Test", systems: 2, gens: "GEN-02 running", ats: "1 on Emergency", running: true },
  { name: "Data Center West", tone: "normal", status: "Normal", systems: 6, gens: "4/4 ready", ats: "6 on Normal" },
];

function DashboardPreview() {
  return (
    <div className="appshot-window" role="img" aria-label="CPC web dashboard preview">
      <div className="appshot-chrome"><i /><i /><i /><span>app.cpc / dashboard</span></div>
      <div className="appshot-app">
        <aside className="appshot-side">
          <img src="/images/cpc-logo.png" alt="" />
          <small className="appshot-tagline">Critical Infrastructure. Managed.</small>
          <em>Overview</em>
          <span className="active">▦ Dashboard</span><span>⌖ Map View</span>
          <em>Monitoring</em>
          <span>⚠ Alarms <b>2</b></span><span>☏ On-Call</span><span>⌁ Trending</span><span>▤ Reports</span>
          <em>Administration</em>
          <span>⚙ Device Administration</span><span>⚑ Alarm Configuration</span>
          <div className="appshot-user"><i>TR</i><div><b>Facility Admin</b><small>Super Admin</small></div></div>
        </aside>
        <div className="appshot-main">
          <header className="appshot-head">
            <div><small>Active Resellers › Northwind Health</small><b>Dashboard</b></div>
            <span className="appshot-search">⌕ Search resellers, customers, sites, systems…</span>
            <span className="appshot-bell">🔔<i>2</i></span>
          </header>
          <div className="appshot-banner tone-normal">
            <div><b>All Systems Normal</b><small>12 systems reporting live data · 1 generator test in progress</small></div>
            <span>No active alarms ▾</span>
          </div>
          <div className="appshot-totals">
            <div className="purple"><b>3</b><span>Resellers</span></div>
            <div className="blue"><b>8</b><span>Customers</span></div>
            <div className="amber"><b>14</b><span>Sites</span></div>
            <div className="cyan"><b>26</b><span>Systems</span></div>
          </div>
          <div className="appshot-sites">
            {SITES.map((site) => (
              <div className={`appshot-site status-${site.tone}`} key={site.name}>
                <div className="appshot-site-top"><b>{site.name}</b><span className={`appshot-pill pill-${site.tone}`}>{site.status}</span></div>
                <dl><dt>Systems</dt><dd>{site.systems}</dd><dt>Generators</dt><dd>{site.gens}</dd><dt>ATS</dt><dd>{site.ats}</dd></dl>
                {site.running && <span className="appshot-running">● Generator running</span>}
              </div>
            ))}
          </div>
          <div className="appshot-trend">
            <div><b>GEN-01 · Load (kW)</b><small>Today · Trending</small></div>
            <svg viewBox="0 0 300 60" preserveAspectRatio="none" aria-hidden="true">
              <polyline points="0,48 25,46 50,47 75,40 100,22 125,18 150,20 175,19 200,24 225,44 250,46 275,45 300,46" fill="none" stroke="#3b82f6" strokeWidth="2" />
              <polyline points="0,48 25,46 50,47 75,40 100,22 125,18 150,20 175,19 200,24 225,44 250,46 275,45 300,46 300,60 0,60" fill="rgba(59,130,246,.15)" stroke="none" />
            </svg>
          </div>
        </div>
      </div>
    </div>
  );
}

function PhoneFrame({ children, offset }) {
  return <div className={`appshot-phone${offset ? " offset" : ""}`}><div className="appshot-notch" /><div className="appshot-status"><span>9:41</span><span>▮▮▮ ◔</span></div>{children}</div>;
}

function PhoneDashboard() {
  return (
    <PhoneFrame>
      <div className="appshot-phone-bar"><span>☰</span><img src="/images/cpc-logo.png" alt="" /><span>🔔</span></div>
      <div className="appshot-phone-hero">
        <small>Critical Power Command</small>
        <b>Real-Time Power Visibility. Across Every Facility.</b>
        <div><span>⚡ Systems</span><span>⚠ Alarms</span></div>
      </div>
      <div className="appshot-phone-stats">
        <div className="purple"><b>3</b><span>Total Resellers</span></div>
        <div className="blue"><b>8</b><span>Total Customers</span></div>
        <div className="amber"><b>14</b><span>Total Sites</span></div>
        <div className="cyan"><b>26</b><span>Total Systems</span></div>
      </div>
      <div className="appshot-phone-alarm"><span>⚠</span><div><b>GEN-02 test running</b><small>North Tower · started 10 min ago</small></div></div>
    </PhoneFrame>
  );
}

function PhoneGenerator() {
  const load = 72;
  return (
    <PhoneFrame offset>
      <div className="appshot-phone-detail"><span>‹</span><div><b>GEN-02</b><small>North Tower · 500 kW</small></div><em>Running</em></div>
      <div className="appshot-gauge">
        <svg viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="15" fill="none" stroke="#1c3856" strokeWidth="4" /><circle cx="18" cy="18" r="15" fill="none" stroke="#22c55e" strokeWidth="4" strokeLinecap="round" strokeDasharray={`${load * 0.942} 94.2`} transform="rotate(-90 18 18)" /></svg>
        <div><b>{load}%</b><small>Load</small></div>
      </div>
      <div className="appshot-readings">
        {[["Active power", "360 kW"], ["Voltage L-L", "480 V"], ["Frequency", "60.0 Hz"], ["Fuel level", "86 %"], ["Oil pressure", "62 PSI"], ["Coolant", "82 °C"]].map(([label, value]) => <div key={label}><small>{label}</small><b>{value}</b></div>)}
      </div>
      <div className="appshot-phone-ats"><span>ATS-02</span><b>On Emergency</b></div>
    </PhoneFrame>
  );
}
