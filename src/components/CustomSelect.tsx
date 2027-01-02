import { ChevronDown } from "lucide-react";

type CustomSelectOption = {
  label: string;
  value: string;
};

type CustomSelectProps = {
  label: string;
  name?: string;
  required?: boolean;
  disabled?: boolean;
  autoComplete?: string;
  options: Array<string | CustomSelectOption>;
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  className?: string;
};

function normalizeOption(option: string | CustomSelectOption): CustomSelectOption {
  return typeof option === "string" ? { label: option, value: option } : option;
}

export function CustomSelect({ label, name, options, value, defaultValue, onChange, className, required, disabled, autoComplete }: CustomSelectProps) {
  return (
    <label className={["custom-select", className].filter(Boolean).join(" ")}>
      <span className="custom-select-label">{label}</span>
      <select
        className="custom-select-trigger"
        name={name}
        value={value}
        defaultValue={defaultValue}
        required={required}
        disabled={disabled}
        autoComplete={autoComplete}
        onChange={(event) => onChange?.(event.target.value)}
      >
        {options.map(normalizeOption).map((option) => (
          <option key={option.value} value={option.value}>{option.label}</option>
        ))}
      </select>
      <ChevronDown className="select-chevron" size={16} aria-hidden="true" />
    </label>
  );
}
