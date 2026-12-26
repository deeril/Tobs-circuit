import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, CarFront, LogOut, MapPin, RotateCw, XCircle } from 'lucide-react';

const formatFare = (amount, currency) => new Intl.NumberFormat('en-NG', {
  style: 'currency',
  currency: currency || 'NGN',
  maximumFractionDigits: 0
}).format(Number(amount) || 0);

function isCancellable(status) {
  return ['REQUESTED', 'SEARCHING', 'DRIVER_ASSIGNED', 'DRIVER_ACCEPTED', 'DRIVER_EN_ROUTE', 'DRIVER_ARRIVED']
    .includes(String(status || '').toUpperCase());
}

export default function PassengerRideBooking({ currentUser, onLogout, request, AddressInput }) {
  const [pickupAddress, setPickupAddress] = useState('');
  const [pickup, setPickup] = useState(null);
  const [destinationAddress, setDestinationAddress] = useState('');
  const [destination, setDestination] = useState(null);
  const [quote, setQuote] = useState(null);
  const [trips, setTrips] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const refreshTrips = useCallback(async () => {
    try {
      const { trips: nextTrips } = await request('/api/passenger-trips');
      setTrips(Array.isArray(nextTrips) ? nextTrips : []);
      setError('');
    } catch (loadError) {
      setError(loadError.message);
    }
  }, [request]);

  useEffect(() => {
    let active = true;
    request('/api/passenger-trips')
      .then(({ trips: nextTrips }) => {
        if (active) setTrips(Array.isArray(nextTrips) ? nextTrips : []);
      })
      .catch(loadError => {
        if (active) setError(loadError.message);
      });
    return () => { active = false; };
  }, [request]);

  const getEstimate = async event => {
    event.preventDefault();
    setError('');
    setQuote(null);
    if (!pickup || !destination) {
      setError('Choose both pickup and destination from the address suggestions.');
      return;
    }
    setBusy(true);
    try {
      const estimate = await request('/api/passenger-trips/estimate', {
        method: 'POST',
        body: JSON.stringify({ from: pickup, to: destination, pickupAddress, destinationAddress })
      });
      setQuote(estimate);
    } catch (estimateError) {
      setError(estimateError.message);
    } finally {
      setBusy(false);
    }
  };

  const bookRide = async () => {
    if (!quote || !pickup || !destination) return;
    setBusy(true);
    setError('');
    try {
      const { trip } = await request('/api/passenger-trips', {
        method: 'POST',
        body: JSON.stringify({
          from: pickup,
          to: destination,
          pickupAddress,
          destinationAddress,
          quoteToken: quote.quoteToken,
          idempotencyKey: window.crypto.randomUUID()
        })
      });
      setTrips(previous => [trip, ...previous.filter(item => item.ride_id !== trip.ride_id)]);
      setQuote(null);
    } catch (bookingError) {
      setError(bookingError.message);
    } finally {
      setBusy(false);
    }
  };

  const cancelTrip = async rideId => {
    setBusy(true);
    setError('');
    try {
      const { trip } = await request(`/api/passenger-trips/${encodeURIComponent(rideId)}/cancel`, {
        method: 'POST',
        body: JSON.stringify({})
      });
      setTrips(previous => previous.map(item => item.ride_id === rideId ? trip : item));
    } catch (cancelError) {
      setError(cancelError.message);
    } finally {
      setBusy(false);
    }
  };

  const resetPickup = value => {
    setPickupAddress(value);
    setPickup(null);
    setQuote(null);
  };

  const resetDestination = value => {
    setDestinationAddress(value);
    setDestination(null);
    setQuote(null);
  };

  return (
    <main className="min-h-screen bg-slate-950 px-4 py-6 text-slate-100 sm:px-8">
      <div className="mx-auto max-w-3xl">
        <header className="mb-6 flex items-center justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-emerald-400">Tobs rides · Lagos pilot</p>
            <h1 className="mt-1 text-2xl font-black">Ride booking</h1>
            <p className="mt-1 text-sm text-slate-400">Hello, {currentUser.name}</p>
          </div>
          <button type="button" onClick={onLogout} className="flex items-center gap-2 rounded-xl border border-slate-700 px-3 py-2 text-sm font-bold text-slate-300 hover:bg-slate-800">
            <LogOut size={16} /> Sign out
          </button>
        </header>

        <section className="rounded-3xl border border-slate-800 bg-slate-900 p-5 shadow-xl sm:p-7">
          <form onSubmit={getEstimate} className="space-y-4">
            <label className="block space-y-2 text-sm font-bold">
              <span className="flex items-center gap-2"><MapPin size={16} className="text-emerald-400" /> Pickup</span>
              <AddressInput
                value={pickupAddress}
                onChange={resetPickup}
                onSelect={(address, coordinates) => {
                  setPickupAddress(address);
                  setPickup(coordinates);
                  setQuote(null);
                }}
                placeholder="Search pickup address"
                inputClassName="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 text-sm text-white outline-none focus:border-emerald-400"
                proximity={{ lat: 6.5244, lng: 3.3792 }}
              />
            </label>
            <label className="block space-y-2 text-sm font-bold">
              <span className="flex items-center gap-2"><MapPin size={16} className="text-rose-400" /> Destination</span>
              <AddressInput
                value={destinationAddress}
                onChange={resetDestination}
                onSelect={(address, coordinates) => {
                  setDestinationAddress(address);
                  setDestination(coordinates);
                  setQuote(null);
                }}
                placeholder="Search destination"
                inputClassName="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 text-sm text-white outline-none focus:border-emerald-400"
                proximity={pickup}
              />
            </label>
            <button type="submit" disabled={busy} className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-400 px-4 py-3 font-black text-slate-950 hover:bg-emerald-300 disabled:opacity-50">
              <CarFront size={18} /> {busy ? 'Getting estimate…' : 'Get ride estimate'}
            </button>
          </form>

          <div className="mt-4 rounded-xl border border-amber-900/70 bg-amber-950/30 p-3 text-xs leading-relaxed text-amber-200">
            Fare estimates use a separate ride rate set by the platform owner. Payments and driver matching are not connected yet, so a request is not a confirmed booking. You can cancel until the trip starts; no in-app cancellation fee is currently applied.
          </div>
          {error && (
            <p role="alert" className="mt-4 flex gap-2 rounded-xl border border-rose-900 bg-rose-950/40 p-3 text-sm text-rose-200">
              <AlertCircle size={17} className="shrink-0" /> {error}
            </p>
          )}
          {quote && (
            <div className="mt-5 rounded-2xl border border-emerald-800 bg-emerald-950/30 p-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-emerald-300">Standard ride · estimated</p>
                  <p className="mt-1 text-2xl font-black">{formatFare(quote.estimate.amount, quote.estimate.currency)}</p>
                  <p className="mt-1 text-xs text-slate-400">
                    {quote.route.distanceKm.toFixed(1)} km · {Math.round(quote.route.durationMinutes)} min
                  </p>
                </div>
                <button type="button" disabled={busy} onClick={bookRide} className="rounded-xl bg-emerald-400 px-4 py-3 text-sm font-black text-slate-950 hover:bg-emerald-300 disabled:opacity-50">
                  {busy ? 'Requesting…' : 'Request ride'}
                </button>
              </div>
            </div>
          )}
        </section>

        <section className="mt-6 rounded-3xl border border-slate-800 bg-slate-900 p-5 sm:p-7">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-lg font-black">Your ride requests</h2>
            <button type="button" onClick={refreshTrips} aria-label="Refresh ride requests" className="rounded-lg p-2 text-slate-400 hover:bg-slate-800 hover:text-white">
              <RotateCw size={17} />
            </button>
          </div>
          {trips.length === 0 ? (
            <p className="rounded-xl border border-dashed border-slate-700 p-5 text-center text-sm text-slate-400">No ride requests yet.</p>
          ) : (
            <ul className="space-y-3">
              {trips.map(trip => (
                <li key={trip.ride_id} className="rounded-2xl border border-slate-800 bg-slate-950 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-bold">{trip.pickup_address}</p>
                      <p className="my-1 text-xs text-slate-500">to</p>
                      <p className="text-sm font-bold">{trip.destination_address}</p>
                      <p className="mt-2 text-xs text-slate-400">
                        {formatFare(trip.estimated_fare, trip.currency)} · {String(trip.status).replaceAll('_', ' ')}
                      </p>
                    </div>
                    {isCancellable(trip.status) && (
                      <button type="button" disabled={busy} onClick={() => cancelTrip(trip.ride_id)} className="flex items-center gap-1 rounded-lg border border-rose-900 px-3 py-2 text-xs font-bold text-rose-300 hover:bg-rose-950 disabled:opacity-50">
                        <XCircle size={14} /> Cancel
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </main>
  );
}
