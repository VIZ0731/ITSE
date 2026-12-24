export function HelpPanel() {
  return (
    <section aria-labelledby="help-title" className="help-section">
      <p className="eyebrow">Using Campus Rooms</p>
      <h2 id="help-title">A simple guide</h2>
      <div className="help-grid">
        <article className="help-card">
          <span className="help-number">1</span>
          <h3>Pick a room</h3>
          <p>Open Rooms to compare the active demonstration rooms and their capacities, then choose Reserve this room.</p>
        </article>
        <article className="help-card">
          <span className="help-number">2</span>
          <h3>Choose your hours</h3>
          <p>Pick a date and start and end times in Oslo time. The end must be later than the start, and the session cannot begin in the past.</p>
        </article>
        <article className="help-card">
          <span className="help-number">3</span>
          <h3>Manage your bookings</h3>
          <p>My bookings shows only your records. Cancelling keeps the record with a Cancelled badge and releases the slot for a new reservation.</p>
        </article>
      </div>
      <aside className="help-note">
        <h3>About overlapping bookings</h3>
        <p>Two active bookings for the same room may touch at an endpoint (10:00–11:00 and 11:00–12:00 are allowed), but they cannot share actual time. The database checks this rule, including when two requests arrive together.</p>
        <p>Cancelled bookings do not block a room. This project is a local course demonstration, not a production university service.</p>
      </aside>
    </section>
  );
}
