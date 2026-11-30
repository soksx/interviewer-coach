import { Check, ChevronsUpDown, Eye, EyeOff } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

/** A titled group of related settings. */
export function Card({ title, children, className }: { title?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn("flex flex-col gap-3 rounded-lg border bg-card p-3.5", className)}>
      {title && <h3 className="text-[13px] font-semibold">{title}</h3>}
      {children}
    </section>
  );
}

/** A label above a control, with an optional line of help under it. */
export function Field({ label, hint, children, className }: { label: ReactNode; hint?: ReactNode; children: (id: string) => ReactNode; className?: string }) {
  const id = useId();
  return (
    <div className={cn("flex min-w-0 flex-1 flex-col gap-1.5", className)}>
      <Label htmlFor={id} className="text-xs font-medium text-muted-foreground">
        {label}
      </Label>
      {children(id)}
      {hint && <p className="text-xs leading-snug text-muted-foreground">{hint}</p>}
    </div>
  );
}

export interface Option {
  value: string;
  label: string;
}

/** A dropdown drawn by the app, so it looks the same on every system and stays inside the panel. */
export function Choice({ id, value, options, onChange, placeholder }: { id?: string; value: string; options: Option[]; onChange: (value: string) => void; placeholder?: string }) {
  return (
    // An empty value shows the placeholder (Radix treats "" as "nothing selected" only as undefined).
    <Select value={value || undefined} onValueChange={onChange}>
      <SelectTrigger id={id} className="w-full min-w-0">
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent position="popper" className="max-h-72">
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** A text box that saves when focus leaves it. */
export function CommitInput({ id, value, onCommit, placeholder }: { id?: string; value: string; onCommit: (value: string) => void; placeholder?: string }) {
  return (
    <Input
      id={id}
      key={value}
      defaultValue={value}
      placeholder={placeholder}
      onBlur={(e) => e.target.value.trim() !== value && onCommit(e.target.value.trim())}
      spellCheck={false}
      autoComplete="off"
    />
  );
}

/** An API key: hidden by default, with a button to check what was pasted. */
export function SecretInput({ id, value, onCommit, showLabel, hideLabel }: { id?: string; value: string; onCommit: (value: string) => void; showLabel: string; hideLabel: string }) {
  const [shown, setShown] = useState(false);
  return (
    <div className="relative">
      <Input
        id={id}
        key={value}
        type={shown ? "text" : "password"}
        defaultValue={value}
        onBlur={(e) => e.target.value.trim() !== value && onCommit(e.target.value.trim())}
        spellCheck={false}
        autoComplete="off"
        className="pr-9 font-mono text-xs"
      />
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        className="absolute top-1/2 right-1.5 -translate-y-1/2 text-muted-foreground"
        onClick={() => setShown(!shown)}
        aria-label={shown ? hideLabel : showLabel}
        title={shown ? hideLabel : showLabel}
      >
        {shown ? <EyeOff /> : <Eye />}
      </Button>
    </div>
  );
}

/** A switch with its explanation: the whole row reads as one setting. */
export function SwitchRow({ label, hint, checked, onChange }: { label: ReactNode; hint?: ReactNode; checked: boolean; onChange: (checked: boolean) => void }) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        <Label htmlFor={id} className="text-[13px] leading-snug font-medium">
          {label}
        </Label>
        {hint && <p className="mt-0.5 text-xs leading-snug text-muted-foreground">{hint}</p>}
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onChange} className="mt-0.5" />
    </div>
  );
}

/** Pick from a list or type anything: model names change faster than any list. */
export function Combobox({
  id,
  value,
  options,
  onChange,
  searchLabel,
  useLabel,
}: {
  id?: string;
  value: string;
  options: string[];
  onChange: (value: string) => void;
  searchLabel: string;
  useLabel: (typed: string) => string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const typed = query.trim();
  const pick = (next: string) => {
    setOpen(false);
    setQuery("");
    if (next !== value) onChange(next);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button id={id} variant="outline" role="combobox" aria-expanded={open} className="w-full min-w-0 justify-between px-3 font-normal">
          <span className={cn("truncate font-mono text-xs", !value && "text-muted-foreground")}>{value || "…"}</span>
          <ChevronsUpDown className="opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-(--radix-popover-trigger-width) min-w-64 p-0">
        <Command>
          <CommandInput placeholder={searchLabel} value={query} onValueChange={setQuery} />
          <CommandList className="max-h-56">
            <CommandEmpty className="hidden" />
            {typed && !options.includes(typed) && (
              <CommandGroup forceMount>
                <CommandItem forceMount value={`\u0000${typed}`} onSelect={() => pick(typed)}>
                  {useLabel(typed)}
                </CommandItem>
              </CommandGroup>
            )}
            <CommandGroup>
              {options.map((option) => (
                <CommandItem key={option} value={option} onSelect={() => pick(option)} className="font-mono text-xs">
                  <Check className={cn(option === value ? "opacity-100" : "opacity-0")} />
                  {option}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
