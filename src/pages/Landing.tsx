import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { FolderUp, KeyRound, Link2, Lock, UploadCloud } from '../components/ui/icons';
import { DecryptText, SealTicker } from '../components/landing/HeroBits';
import { PICK_EVENT } from '../components/landing/sealCore';
import { BrandLogo, BrandStrip, brandForUrl } from '../components/landing/Brands';
import { Closing } from '../components/landing/Closing';
import { PixelFooter } from '../components/landing/PixelFooter';
import { LogoMark } from '../components/ui/Logo';
import { useSession } from '../stores/session';
import { LensHero } from '../components/landing/LensHero';
import { Benefits } from '../components/landing/Chapters';
import { Faq, KeyFeatures, Products, SearchShowcase, Security, TryIt, Unbox } from '../components/landing/Sections';
import { useReveal } from '../components/landing/scroll';
import '../components/landing/landing.css';

const FONTS_ID = 'lp-fonts';
const FONTS_HREF = 'https://fonts.googleapis.com/css2?family=Figtree:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;500&display=swap';

export default function Landing() {
  const root = useRef<HTMLDivElement>(null);
  const signedIn = useSession((s) => s.status === 'ready');
  const [solid, setSolid] = useState(false);
  const [navHidden, setNavHidden] = useState(false);
  useReveal(root);

  useEffect(() => {
    if (!document.getElementById(FONTS_ID)) {
      const link = document.createElement('link');
      link.id = FONTS_ID;
      link.rel = 'stylesheet';
      link.href = FONTS_HREF;
      document.head.appendChild(link);
    }
    const prevTitle = document.title;
    document.title = 'Moments · Your memories, for your eyes only';
    const meta = document.querySelector('meta[name="theme-color"]');
    const prevColor = meta?.getAttribute('content');
    meta?.setAttribute('content', '#111214');
    // Header: solid once scrolled; slides away while scrolling down and returns only
    // after a deliberate scroll up (~50px), so small layout/scroll-anchoring nudges don't flash it.
    let lastY = window.scrollY;
    let upTravel = 0;
    const onScroll = () => {
      const y = window.scrollY;
      const dy = y - lastY;
      lastY = y;
      setSolid(y > 24);
      if (y < 160) {
        upTravel = 0;
        setNavHidden(false);
      } else if (dy > 0) {
        upTravel = 0;
        setNavHidden(true);
      } else if (dy < 0) {
        upTravel -= dy;
        if (upTravel > 48) setNavHidden(false);
      }
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      document.title = prevTitle;
      if (prevColor) meta?.setAttribute('content', prevColor);
    };
  }, []);

  return (
    <div ref={root} className="lp">
      <nav className="lp-nav" data-solid={solid || undefined} data-hidden={navHidden || undefined}>
        <Link to="/" className="lp-brand" aria-label="Moments home">
          <LogoMark className="h-[24px] w-[34px]" />
          <span>moments</span>
        </Link>
        <div className="lp-nav-links">
          <a href="#story">Privacy</a>
          <a href="#features">Features</a>
          <a href="#how">How it works</a>
          <a href="#faq">FAQ</a>
        </div>
        <div className="lp-nav-cta">
          <a href="#try" className="lp-nav-pill">
            Try it
          </a>
          {signedIn ? (
            <Link to="/dashboard" className="lp-nav-pill lp-nav-pill-solid">
              Open library
            </Link>
          ) : (
            <>
              <Link to="/login" className="lp-nav-signin">
                Sign in
              </Link>
              <Link to="/signup" className="lp-nav-pill lp-nav-pill-solid">
                Get started
              </Link>
            </>
          )}
        </div>
      </nav>

      <main>
        <LensHero>
          <HeroContent signedIn={signedIn} />
        </LensHero>
        <BrandStrip />
        <Benefits />
        <Products />
        <Unbox />
        <TryIt />
        <SearchShowcase />
        <Security />
        <KeyFeatures />
        <Faq />
        <Closing />
      </main>

      <footer className="lp-footer">
        <div className="lp-wrap lp-footer-grid">
          <div className="lp-footer-brand">
            <Link to="/" className="lp-brand">
              <LogoMark className="h-[22px] w-[31px]" />
              <span>moments</span>
            </Link>
            <p>Your photos, videos and documents, encrypted on your device and readable only by you.</p>
          </div>
          <div>
            <h4>Product</h4>
            <a href="#features">Photos & albums</a>
            <a href="#features">Automations</a>
            <a href="#features">Sharing</a>
            <a href="#features">Secure Vault</a>
            <Link to="/extension">Browser extension</Link>
          </div>
          <div>
            <h4>Learn</h4>
            <a href="#security">Security</a>
            <a href="#how">How it works</a>
            <a href="#try">Try the encryption</a>
            <a href="#faq">FAQ</a>
          </div>
          <div>
            <h4>Account</h4>
            <Link to="/login">Sign in</Link>
            <Link to="/signup">Create account</Link>
          </div>
        </div>
        <div className="lp-wrap lp-footer-bottom">
          <span>© {new Date().getFullYear()} Moments</span>
          <span className="lp-footer-lock">
            <Lock size={14} /> End-to-end encrypted
          </span>
        </div>
        <PixelFooter />
      </footer>
    </div>
  );
}

/** Hero copy + the big pill input, modelled on Spaceship's domain search. */
function HeroContent({ signedIn }: { signedIn: boolean }) {
  const navigate = useNavigate();
  const [mode, setMode] = useState<'upload' | 'link'>('upload');
  const [url, setUrl] = useState('');
  // The pasted link's site, shown as its logo in the field.
  const brand = mode === 'link' ? brandForUrl(url) : null;

  const go = (e?: FormEvent) => {
    e?.preventDefault();
    if (!signedIn) navigate('/signup');
    else navigate(mode === 'link' ? '/automations' : '/dashboard');
  };

  return (
    <>
      <h1 className="lp-hero-title lp-rise">
        <DecryptText text="Your memories, for your eyes only" />
      </h1>
      <p className="lp-hero-sub lp-rise" style={{ animationDelay: '260ms' }}>
        End-to-end encrypted photos, videos and documents
      </p>

      <div className="lp-toggle lp-rise" role="tablist" aria-label="Add to Moments" data-mode={mode} style={{ animationDelay: '360ms' }}>
        <span className="lp-toggle-thumb" aria-hidden />
        <button type="button" role="tab" aria-selected={mode === 'upload'} onClick={() => setMode('upload')}>
          Upload
        </button>
        <button type="button" role="tab" aria-selected={mode === 'link'} onClick={() => setMode('link')}>
          From a link
        </button>
      </div>

      <form className="lp-searchfield lp-rise" onSubmit={go} style={{ animationDelay: '440ms' }}>
        {mode === 'upload' ? (
          <UploadCloud size={22} className="lp-searchfield-icon" />
        ) : brand ? (
          <BrandLogo key={brand.key} brand={brand} size={22} className="lp-searchfield-icon lp-searchfield-brand" />
        ) : (
          <Link2 size={22} className="lp-searchfield-icon" />
        )}
        {mode === 'upload' ? (
          // Opens the picker for the in-hero encryption demo (HeroDrop); dropping anywhere on the hero works too.
          <button type="button" className="lp-searchfield-input lp-searchfield-fake" onClick={() => window.dispatchEvent(new Event(PICK_EVENT))}>
            Drop a photo here to encrypt it, or choose one…
          </button>
        ) : (
          <input className="lp-searchfield-input" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="Paste a YouTube, Instagram or TikTok link…" aria-label="Link to save" inputMode="url" />
        )}
        <button type="button" className="lp-searchfield-ghost" onClick={() => go()}>
          {mode === 'upload' ? (
            <>
              <FolderUp size={18} /> Folder
            </>
          ) : (
            'Audio only'
          )}
        </button>
        <button type="submit" className="lp-searchfield-go">
          {mode === 'upload' ? 'Upload' : 'Save'}
        </button>
      </form>

      <div className="lp-promos lp-rise" style={{ animationDelay: '520ms' }}>
        <span>
          <Lock size={15} /> AES-256, on your device
        </span>
        <a href="#security">
          <KeyRound size={15} /> Secure Vault · rolling out
        </a>
      </div>

      <SealTicker />
    </>
  );
}
