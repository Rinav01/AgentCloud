import type { StepId } from "@/lib/deployment/deploymentSteps";

/** One drawing per step, each showing what that step does. Decoration only. */
const ART: Record<StepId, React.ReactNode> = {
  // A branch's commits travelling from the repository into a clean workspace.
  code: (
    <>
      <rect x="40" y="40" width="130" height="110" rx="12" />
      <path d="M70 70v50M70 95c0-18 40-8 40-30" />
      <circle cx="70" cy="70" r="7" className="ac-fill" />
      <circle cx="70" cy="120" r="7" className="ac-fill" />
      <circle cx="110" cy="62" r="7" className="ac-fill ac-art-blink" />
      <path d="M180 95h200" className="ac-art-flow" />
      {[0, 1, 2].map((i) => (
        <g key={i} className="ac-art-travel" style={{ animationDelay: `${i * -1}s` }}>
          <path d="M190 78h18l8 8v26h-26z" className="ac-solid" />
          <path d="M196 94h14M196 102h10" />
        </g>
      ))}
      <path d="M390 62h44l12 14h74v74h-130z" />
      <path d="M412 104h86M412 122h58" opacity="0.6" />
    </>
  ),
  // A scanning beam reading a file while checks tick off.
  scan: (
    <>
      <rect x="110" y="24" width="150" height="152" rx="10" />
      {[50, 68, 86, 104, 122, 140].map((y, i) => (
        <path key={y} d={`M${130 + (i % 3) * 10} ${y}h${70 - (i % 2) * 24}`} opacity="0.55" />
      ))}
      <path d="M100 40h170" className="ac-art-scan ac-bright" strokeWidth="3" />
      {[50, 90, 130].map((y, i) => (
        <g key={y}>
          <circle cx="330" cy={y} r="11" />
          <path d={`M324 ${y}l4 4 8-8`} className="ac-art-tick ac-good" style={{ animationDelay: `${i * 0.6}s` }} />
          <path d={`M354 ${y}h${100 - i * 18}`} opacity="0.55" />
        </g>
      ))}
    </>
  ),
  // Keys going into a vault.
  secrets: (
    <>
      <rect x="300" y="28" width="150" height="144" rx="16" />
      <circle cx="375" cy="100" r="44" />
      <g className="ac-art-spin">
        <circle cx="375" cy="100" r="18" />
        <path d="M375 56v26M375 118v26M331 100h26M393 100h26" />
      </g>
      {[60, 100, 140].map((y, i) => (
        <g key={y} className="ac-art-key" style={{ animationDelay: `${i * -1.3}s` }}>
          <circle cx="112" cy={y} r="11" className="ac-solid" />
          <path d={`M123 ${y}h46M155 ${y}v10M166 ${y}v8`} />
        </g>
      ))}
    </>
  ),
  // Image layers dropping into place beside a test flask.
  build: (
    <>
      {[0, 1, 2].map((i) => (
        <g key={i} className="ac-art-drop" style={{ animationDelay: `${i * 0.45}s` }}>
          <path d={`M110 ${132 - i * 34}l70-22 70 22-70 22z`} className="ac-solid" />
          <path d={`M110 ${132 - i * 34}v14l70 22 70-22v-14`} />
        </g>
      ))}
      <path d="M270 106h90" className="ac-art-flow" />
      <path d="M410 34h44M418 34v48l-36 68a10 10 0 0 0 9 15h82a10 10 0 0 0 9-15l-36-68V34" />
      <path d="M396 128h72" opacity="0.6" />
      {[[420, 148], [440, 140], [434, 156]].map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r="4" className="ac-art-bubble" style={{ animationDelay: `${i * 0.7}s` }} />
      ))}
    </>
  ),
  // The agent's loop: fail, diagnose, patch, test again.
  repair: (
    <>
      <circle cx="200" cy="100" r="66" className="ac-art-flow" />
      <g className="ac-art-orbit" style={{ transformOrigin: "200px 100px" }}>
        <circle cx="200" cy="34" r="7" className="ac-fill" />
      </g>
      {[[200, 34], [266, 100], [200, 166], [134, 100]].map(([x, y]) => (
        <circle key={`${x}-${y}`} cx={x} cy={y} r="15" />
      ))}
      <path d="M195 29l10 10M205 29l-10 10" className="ac-bad" />
      <circle cx="264" cy="98" r="5" />
      <path d="M268 102l5 5M194 172l12-12M128 101l4 4 8-9" />
      <rect x="330" y="50" width="150" height="100" rx="10" />
      <path d="M348 78h10M366 78h80" className="ac-bad ac-art-blink" />
      <path d="M348 102h10M353 97v10M366 102h92" className="ac-good" />
      <path d="M366 126h56" opacity="0.55" />
    </>
  ),
  // The exact build, waiting for your stamp.
  approve: (
    <>
      <rect x="150" y="26" width="170" height="150" rx="10" />
      <path d="M172 56h96M172 76h126M172 96h80" opacity="0.55" />
      <path d="M172 148c14-22 20 14 34-4s18 8 40-2" className="ac-art-draw" />
      <g className="ac-art-stamp">
        <path d="M390 46l46 18v34c0 30-20 46-46 56-26-10-46-26-46-56V64z" className="ac-solid" />
        <path d="M370 98l14 14 28-30" className="ac-good" strokeWidth="3" />
      </g>
    </>
  ),
  // The app answering the world.
  live: (
    <>
      {[0, 1, 2].map((i) => (
        <circle key={i} cx="170" cy="100" r="62" className="ac-art-pulse" style={{ animationDelay: `${i}s` }} />
      ))}
      <circle cx="170" cy="100" r="62" className="ac-solid" />
      <ellipse cx="170" cy="100" rx="28" ry="62" />
      <path d="M108 100h124M118 68h104M118 132h104" />
      <path d="M270 100h60l14-40 22 76 18-52 12 16h100" className="ac-art-draw ac-good" strokeWidth="2.5" />
    </>
  ),
};

export default function StepArt({ step, failed }: { step: StepId; failed?: boolean }) {
  return (
    <svg
      key={step}
      viewBox="0 0 560 200"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      data-testid={`step-art-${step}`}
      className={`ac-art mx-auto w-full max-w-xl ${failed ? "ac-art-failed" : ""}`}
    >
      {ART[step]}
    </svg>
  );
}
