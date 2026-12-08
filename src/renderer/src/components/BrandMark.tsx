export function BrandMark({ size = 19 }: { size?: number }): React.JSX.Element {
  return (
    <svg
      className="brand-mark"
      width={size}
      height={size}
      viewBox="0 0 64 64"
      role="img"
      aria-label="KothaFlow"
    >
      <rect width="64" height="64" rx="17" fill="currentColor" />
      <g fill="var(--brand-mark-bars, #f7f7f4)">
        <rect x="14" y="24" width="4.3" height="16" rx="2.15" />
        <rect x="22" y="17" width="4.3" height="30" rx="2.15" />
        <rect x="30" y="12" width="4.3" height="40" rx="2.15" />
        <rect x="38" y="19" width="4.3" height="26" rx="2.15" />
        <rect x="46" y="25" width="4.3" height="14" rx="2.15" />
      </g>
    </svg>
  )
}
