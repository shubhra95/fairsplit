import { Link } from 'react-router-dom';

export default function Brand({ right }: { right?: React.ReactNode }) {
  return (
    <header className="topbar">
      <Link to="/" className="brand" aria-label="FairSplit home">
        <svg viewBox="0 0 32 32" aria-hidden="true">
          <rect width="32" height="32" rx="7" fill="var(--calm)" />
          <path d="M9 7h14v18l-2.3-1.6L18.3 25 16 23.4 13.7 25l-2.4-1.6L9 25z" fill="var(--bg)" />
          <path d="M12 12h8M12 16h8M12 20h5" stroke="var(--calm)" strokeWidth="1.6" />
        </svg>
        FairSplit
      </Link>
      {right}
    </header>
  );
}
