export function BrandLogo({
  size = 36,
  className = '',
}: {
  size?: number;
  className?: string;
}) {
  return (
    <img
      src="/logo.png"
      alt="WaitWise logo"
      width={size}
      height={size}
      style={{ width: size, height: size }}
      className={`shrink-0 rounded-xl object-cover shadow-sm ${className}`}
    />
  );
}
