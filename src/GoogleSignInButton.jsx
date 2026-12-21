import { useEffect, useRef, useState } from 'react';

const GOOGLE_IDENTITY_SCRIPT = 'https://accounts.google.com/gsi/client';
let googleIdentityPromise;

function loadGoogleIdentity() {
  if (window.google?.accounts?.id) return Promise.resolve(window.google.accounts.id);
  if (googleIdentityPromise) return googleIdentityPromise;

  googleIdentityPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = GOOGLE_IDENTITY_SCRIPT;
    script.async = true;
    script.defer = true;
    script.onload = () => {
      if (window.google?.accounts?.id) resolve(window.google.accounts.id);
      else reject(new Error('Google Identity Services did not initialize.'));
    };
    script.onerror = () => reject(new Error('Google Identity Services could not load.'));
    document.head.appendChild(script);
  }).catch(error => {
    googleIdentityPromise = null;
    throw error;
  });

  return googleIdentityPromise;
}

export default function GoogleSignInButton({
  clientId,
  onCredential,
  text = 'continue_with'
}) {
  const buttonRef = useRef(null);
  const credentialHandlerRef = useRef(onCredential);
  const [error, setError] = useState('');
  const displayedError = clientId ? error : 'Google sign-in is not configured yet.';

  useEffect(() => {
    credentialHandlerRef.current = onCredential;
  }, [onCredential]);

  useEffect(() => {
    let active = true;
    const buttonElement = buttonRef.current;

    if (!clientId) {
      return () => {
        active = false;
      };
    }

    loadGoogleIdentity()
      .then(googleIdentity => {
        if (!active || !buttonElement) return;
        googleIdentity.initialize({
          client_id: clientId,
          callback: response => {
            if (typeof response?.credential !== 'string' || !response.credential) {
              setError('Google did not return a sign-in token. Please try again.');
              return;
            }
            credentialHandlerRef.current(response.credential);
          }
        });
        googleIdentity.renderButton(buttonElement, {
          theme: 'outline',
          size: 'large',
          text,
          shape: 'rectangular',
          logo_alignment: 'left',
          width: Math.min(buttonElement.clientWidth || 320, 400)
        });
      })
      .catch(loadError => {
        console.error('Could not load Google Identity Services:', loadError);
        if (active) setError('Google sign-in could not load. Check your connection and try again.');
      });

    return () => {
      active = false;
      buttonElement?.replaceChildren();
    };
  }, [clientId, text]);

  return (
    <div className="space-y-2">
      {clientId && <div ref={buttonRef} className="flex min-h-10 justify-center" />}
      {displayedError && (
        <p role="status" className="text-center text-[10px] font-semibold text-slate-400">
          {displayedError}
        </p>
      )}
    </div>
  );
}
