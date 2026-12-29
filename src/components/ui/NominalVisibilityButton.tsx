import { Eye, EyeOff } from "lucide-react";
import { useSettings } from "../../contexts/SettingsContext";

export function NominalVisibilityButton({ onToggle }: { onToggle?: () => void }) {
  const { showNominal, toggleNominal } = useSettings();
  const Icon = showNominal ? Eye : EyeOff;
  const label = showNominal ? "Sembunyikan nominal" : "Tampilkan nominal";

  return (
    <button
      type="button"
      onClick={() => {
        toggleNominal();
        onToggle?.();
      }}
      className="w-10 h-10 rounded-xl flex items-center justify-center text-dark-400 hover:text-primary-400 hover:bg-dark-800 transition-colors cursor-pointer"
      title={label}
      aria-label={label}
    >
      <Icon className="w-5 h-5" aria-hidden="true" />
    </button>
  );
}
