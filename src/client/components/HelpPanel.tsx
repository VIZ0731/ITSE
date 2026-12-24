export function HelpPanel() {
  return (
    <section aria-labelledby="help-title" className="help-section">
      <h2 id="help-title">Help</h2>
      <p className="section-lead">How room booking works in this demo.</p>
      <div className="help-content">
        <h3>Booking a room</h3>
        <p>Open Rooms to see the rooms you can book. Select a room, then enter a date and a start and end time. All times are Oslo time and the booking must start in the future.</p>
        <h3>Cancelling a booking</h3>
        <p>My bookings shows the reservations for your account. Select Cancel booking and confirm to release the time slot. The booking stays in your history marked as cancelled.</p>
        <h3>Overlapping times</h3>
        <p>Two active bookings cannot use the same room at the same time. Back-to-back bookings are allowed. For example, a booking ending at 11:00 does not block another one starting at 11:00.</p>
        <p className="help-note">This is a local course demo. It is not connected to the university's room or login systems.</p>
      </div>
    </section>
  );
}
