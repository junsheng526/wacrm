import { cn } from "@/lib/utils";

interface CodifyLogoProps {
  showCrmBadge?: boolean;
  className?: string;
  size?: "sm" | "md";
}

export function CodifyLogo({
  showCrmBadge = true,
  className,
  size = "sm",
}: CodifyLogoProps) {
  const boxSize = size === "md" ? "h-9 w-9 text-xs" : "h-8 w-8 text-[11px]";
  const textSize = size === "md" ? "text-base" : "text-sm";

  return (
    <span className={cn("inline-flex items-center gap-2.5 select-none", className)}>
      <span
        aria-hidden="true"
        className={cn(
          "inline-flex shrink-0 items-center justify-center rounded-md bg-[#eab308] font-mono font-bold tracking-tighter text-[#101010] shadow-xs",
          boxSize,
        )}
      >
        {"</>"}
      </span>
      <span className={cn("flex items-center gap-1.5 tracking-tight", textSize)}>
        <span className="font-medium text-foreground">
          Codify <strong className="font-bold">Studio</strong>
        </span>
        {showCrmBadge && (
          <span className="rounded bg-[#eab308]/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[#ca8a04] dark:text-[#facc15]">
            CRM
          </span>
        )}
      </span>
    </span>
  );
}
