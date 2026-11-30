export function Spinner() {
  return (
    <div class="flex flex-1 items-center justify-center p-xl" role="status" aria-label="Loading">
      <div class="aikido-spinner h-7 w-7 rounded-full border-2 border-muted border-t-primary" />
      <style>{`
        @keyframes aikido-spin { to { transform: rotate(360deg); } }
        .aikido-spinner { animation: aikido-spin 0.55s linear infinite; }
        @media (prefers-reduced-motion: reduce) {
          .aikido-spinner {
            animation: none;
            border-color: var(--primary);
            opacity: 0.65;
          }
        }
      `}</style>
    </div>
  );
}
