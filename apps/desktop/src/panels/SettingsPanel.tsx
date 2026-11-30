import { AUTO_LANGUAGE, CUSTOM_PROVIDER, LANGUAGES, listModels, LLM_PROVIDERS, STT_PROVIDERS, type Effort } from "@coach/engine";
import { AudioLines, Bot, Keyboard, Languages, Library, Monitor, Power, Video, type LucideIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { Card, Choice, Combobox, CommitInput, Field, SecretInput, SwitchRow, type Option } from "@/components/form";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Slider } from "@/components/ui/slider";
import { cn } from "@/lib/utils";
import { coach, tierSettings } from "../coach";
import { SYSTEM_LANGUAGE, systemLanguage, UI_LANGUAGES, useT, type MessageKey, type Translate } from "../i18n";
import { native, type DisplayInfo } from "../native";
import { platform, SHORTCUT_NAMES, shortcutLabel } from "../platform";
import { useStore, type Config } from "../store";

type ToggleField = "streamSafe" | "autoSwitchView" | "watchScreen" | "diarize" | "forgetAfterSave";
type TextField = "customUrl" | "sttUrl" | "interviewerName" | "libraryRoot";
type Tier = "fast" | "smart";
type Section = "models" | "speech" | "languages" | "meetings" | "library" | "displays" | "shortcuts";

const SECTIONS: { id: Section; label: MessageKey; icon: LucideIcon }[] = [
  { id: "models", label: "settings.models", icon: Bot },
  { id: "speech", label: "settings.speech", icon: AudioLines },
  { id: "languages", label: "settings.languages", icon: Languages },
  { id: "meetings", label: "settings.meetings", icon: Video },
  { id: "library", label: "settings.library", icon: Library },
  { id: "displays", label: "settings.displays", icon: Monitor },
  { id: "shortcuts", label: "settings.shortcuts", icon: Keyboard },
];

/** Anthropic has no model list a browser can ask for, so its suggestions are fixed. */
const ANTHROPIC_MODELS: Record<Tier, string[]> = {
  fast: ["claude-haiku-5-5", "claude-sonnet-5-5"],
  smart: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-fable-5-2"],
};

/** Model lists already fetched, by provider and credentials, so opening Settings does not refetch. */
const modelLists = new Map<string, Promise<string[]>>();

const save = (patch: Partial<Config>) => void coach.updateConfig(patch);

function Toggle({ field, label, hint }: { field: ToggleField; label: MessageKey; hint: MessageKey }) {
  const value = useStore((s) => s.config[field]);
  const t = useT();
  return <SwitchRow label={t(label)} hint={t(hint)} checked={value} onChange={(checked) => save({ [field]: checked })} />;
}

function Pick<K extends keyof Config>({ field, label, hint, options }: { field: K; label: MessageKey; hint?: MessageKey; options: Option[] }) {
  const value = useStore((s) => s.config[field]);
  const t = useT();
  return (
    <Field label={t(label)} hint={hint && t(hint)}>
      {(id) => <Choice id={id} value={String(value)} options={options} onChange={(next) => save({ [field]: next } as Partial<Config>)} />}
    </Field>
  );
}

function Text({ field, label, hint, placeholder }: { field: TextField; label: MessageKey; hint?: MessageKey; placeholder?: string }) {
  const value = useStore((s) => s.config[field]);
  const t = useT();
  return (
    <Field label={t(label)} hint={hint && t(hint)}>
      {(id) => <CommitInput id={id} value={value} placeholder={placeholder} onCommit={(next) => save({ [field]: next })} />}
    </Field>
  );
}

/** The API key of one model provider. */
function ProviderKey({ provider }: { provider: string }) {
  const keys = useStore((s) => s.config.keys);
  const t = useT();
  const label = provider === CUSTOM_PROVIDER ? t("settings.providerKeyOptional") : t("settings.providerKey", { provider: LLM_PROVIDERS[provider]?.label ?? provider });
  return (
    <Field label={label}>
      {(id) => (
        <SecretInput
          id={id}
          value={keys[provider] ?? ""}
          onCommit={(next) => save({ keys: { ...keys, [provider]: next } })}
          showLabel={t("settings.showKey")}
          hideLabel={t("settings.hideKey")}
        />
      )}
    </Field>
  );
}

/** Provider and model for one tier. Changing the provider resets the model to that provider's default. */
function TierCard({ tier }: { tier: Tier }) {
  const config = useStore((s) => s.config);
  const t = useT();
  const settings = tierSettings(config, tier);
  const provider = LLM_PROVIDERS[settings.provider];
  const [listed, setListed] = useState<string[]>([]);
  const listKey = `${settings.provider}|${settings.apiKey}|${settings.baseUrl ?? ""}`;
  useEffect(() => {
    let current = true;
    if (!modelLists.has(listKey)) modelLists.set(listKey, listModels(settings));
    void modelLists.get(listKey)!.then((models) => current && setListed(models));
    return () => {
      current = false;
    };
    // The key captures everything the list depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listKey]);
  const defaults = settings.provider === "anthropic" ? ANTHROPIC_MODELS[tier] : [provider?.[tier] ?? ""];
  const model = config[`${tier}Model`];
  const suggestions = [...new Set([model, ...defaults, ...listed])].filter(Boolean);
  const providers = Object.values(LLM_PROVIDERS).map((p) => ({ value: p.id, label: p.id === CUSTOM_PROVIDER ? t("settings.ownServer") : p.label }));
  return (
    <Card title={t(tier === "fast" ? "settings.fastModel" : "settings.smartModel")}>
      <div className="flex gap-3">
        <Field label={t("settings.provider")} className="flex-[0_0_38%]">
          {(id) => (
            <Choice
              id={id}
              value={settings.provider}
              options={providers}
              onChange={(next) => save({ [`${tier}Provider`]: next, [`${tier}Model`]: LLM_PROVIDERS[next]?.[tier] ?? "" } as Partial<Config>)}
            />
          )}
        </Field>
        <Field label={t("settings.model")}>
          {(id) => (
            <Combobox
              id={id}
              value={model}
              options={suggestions}
              onChange={(next) => save({ [`${tier}Model`]: next } as Partial<Config>)}
              searchLabel={t("settings.modelSearch")}
              useLabel={(typed) => t("settings.modelUse", { model: typed })}
            />
          )}
        </Field>
      </div>
      {tier === "smart" && (
        <Field label={t("settings.effort")}>
          {(id) => (
            <Choice
              id={id}
              value={config.smartEffort}
              options={["low", "medium", "high", "xhigh"].map((v) => ({ value: v, label: v }))}
              onChange={(next) => save({ smartEffort: next as Effort })}
            />
          )}
        </Field>
      )}
    </Card>
  );
}

function displayLabel(d: DisplayInfo, index: number, t: Translate): string {
  return t(d.primary ? "settings.displayPrimary" : "settings.display", { n: String(index + 1), size: `${d.width}×${d.height}` });
}

function Models() {
  const config = useStore((s) => s.config);
  const t = useT();
  const providers = [...new Set([config.fastProvider, config.smartProvider])];
  return (
    <>
      <TierCard tier="fast" />
      <TierCard tier="smart" />
      <Card title={t("settings.apiKeys")}>
        {providers.includes(CUSTOM_PROVIDER) && (
          <Text field="customUrl" label="settings.customUrl" hint="settings.customUrlHint" placeholder="http://localhost:11434/v1" />
        )}
        {providers.map((id) => (
          <ProviderKey key={id} provider={id} />
        ))}
        <p className="text-xs text-muted-foreground">{t("settings.keysNote")}</p>
      </Card>
    </>
  );
}

function Speech() {
  const deepgramKey = useStore((s) => s.config.deepgramKey);
  const t = useT();
  return (
    <Card>
      <Field label={t("settings.deepgramKey")}>
        {(id) => (
          <SecretInput id={id} value={deepgramKey} onCommit={(next) => save({ deepgramKey: next })} showLabel={t("settings.showKey")} hideLabel={t("settings.hideKey")} />
        )}
      </Field>
      <Pick field="sttProvider" label="settings.stt" options={Object.values(STT_PROVIDERS).map((p) => ({ value: p.id, label: p.label }))} />
      <Text field="sttUrl" label="settings.sttUrl" hint="settings.sttUrlHint" placeholder="wss://api.deepgram.com" />
      <Separator />
      <Toggle field="diarize" label="settings.diarize" hint="settings.diarizeHint" />
      <p className="text-xs text-muted-foreground">{t("settings.keysNote")}</p>
    </Card>
  );
}

function LanguageSettings() {
  const t = useT();
  const systemLabel = UI_LANGUAGES.find((l) => l.code === systemLanguage())?.label ?? "English";
  return (
    <Card>
      <Pick
        field="uiLanguage"
        label="settings.appLanguage"
        hint="settings.appLanguageHint"
        options={[{ value: SYSTEM_LANGUAGE, label: t("settings.system", { language: systemLabel }) }, ...UI_LANGUAGES.map((l) => ({ value: l.code, label: l.label }))]}
      />
      <Pick
        field="language"
        label="settings.interviewLanguage"
        hint="settings.interviewLanguageHint"
        options={[
          { value: "guide", label: t("settings.languageFromGuide") },
          { value: AUTO_LANGUAGE, label: t("settings.auto") },
          ...LANGUAGES.map((l) => ({ value: l.code, label: l.label })),
        ]}
      />
    </Card>
  );
}

function Meetings() {
  const { meetingApps, meetingSupported, displays } = useStore();
  const t = useT();
  return (
    <>
      <Card>
        <Pick
          field="onMeeting"
          label="settings.onMeeting"
          hint={meetingSupported ? "settings.onMeetingHint" : "settings.meetingUnsupported"}
          options={[
            { value: "listen", label: t("settings.onMeetingListen") },
            { value: "prompt", label: t("settings.onMeetingPrompt") },
            { value: "off", label: t("settings.onMeetingOff") },
          ]}
        />
        <p className="text-xs text-muted-foreground">
          {t("settings.meetingApps")}: {meetingApps.length ? meetingApps.map((m) => m.label).join(", ") : t("settings.noneRunning")} {t("settings.audioNote")}
        </p>
      </Card>
      <Card>
        <Toggle field="watchScreen" label="settings.watchScreen" hint="settings.watchScreenHint" />
        <Pick
          field="captureSource"
          label="settings.captureSource"
          hint="settings.captureSourceHint"
          options={[
            { value: "meeting", label: t("settings.captureMeeting") },
            { value: "cursor", label: t("settings.captureCursor") },
            ...displays.map((d, i) => ({ value: d.id, label: displayLabel(d, i, t) })),
          ]}
        />
        <Separator />
        <Toggle field="autoSwitchView" label="settings.autoSwitch" hint="settings.autoSwitchHint" />
      </Card>
    </>
  );
}

function LibrarySettings() {
  const path = useStore((s) => s.library.path);
  const t = useT();
  return (
    <>
      <Card>
        <Text field="interviewerName" label="settings.interviewerName" hint="settings.interviewerNameHint" />
        <Separator />
        <Toggle field="forgetAfterSave" label="settings.forgetAfterSave" hint="settings.forgetAfterSaveHint" />
      </Card>
      <Card>
        <Text field="libraryRoot" label="settings.libraryRoot" hint="settings.libraryRootHint" placeholder={path} />
        <p className="text-xs text-muted-foreground">{t("library.where", { path })}</p>
      </Card>
    </>
  );
}

function Displays() {
  const { config, displays } = useStore();
  const t = useT();
  const several = displays.length > 1;
  const each = displays.map((d, i) => ({ value: d.id, label: displayLabel(d, i, t) }));
  return (
    <>
      <Card>
        <Toggle field="streamSafe" label="settings.streamSafe" hint="settings.streamSafeHint" />
      </Card>
      <Card>
        {!several && <p className="text-xs text-muted-foreground">{t("settings.oneDisplay")}</p>}
        <div className="flex gap-3">
          <Pick
            field="workspaceDock"
            label="settings.workspaceDock"
            options={[
              { value: "right", label: t("settings.dockRight") },
              { value: "left", label: t("settings.dockLeft") },
              { value: "center", label: t("settings.dockCenter") },
            ]}
          />
          {several && (
            <Pick
              field="workspaceDisplay"
              label="settings.workspaceDisplay"
              options={[{ value: "same", label: t("settings.workspaceSame") }, { value: "other", label: t("settings.workspaceOther") }, ...each]}
            />
          )}
        </div>
        {several && <Pick field="barDisplay" label="settings.barDisplay" options={[{ value: "auto", label: t("settings.barDisplayAuto") }, ...each]} />}
      </Card>
      <Card>
        <div className="flex gap-3">
          <Pick
            field="uiScale"
            label="settings.uiScale"
            options={[
              { value: "auto", label: t("settings.uiScaleAuto") },
              ...["0.85", "1", "1.15", "1.3", "1.5", "1.75"].map((v) => ({ value: v, label: `${Math.round(Number(v) * 100)}%` })),
            ]}
          />
          <Pick
            field="glass"
            label="settings.glass"
            options={[
              { value: "auto", label: t("settings.glassAuto") },
              { value: "on", label: t("settings.glassOn") },
              { value: "off", label: t("settings.glassOff") },
            ]}
          />
        </div>
        {platform.glassHint && <p className="text-xs text-muted-foreground">{t(platform.glassHint)}</p>}
        <Field label={`${t("settings.opacity")} · ${Math.round(config.opacity * 100)}%`}>
          {(id) => <Slider id={id} className="py-2" min={0.3} max={1} step={0.02} value={[config.opacity]} onValueChange={([value]) => value !== undefined && save({ opacity: value })} />}
        </Field>
      </Card>
    </>
  );
}

/** The global shortcuts, written the way this platform writes them. */
function Shortcuts() {
  const t = useT();
  return (
    <Card>
      {SHORTCUT_NAMES.map((name) => (
        <div key={name} className="flex items-center justify-between gap-4">
          <span>{t(`shortcut.${name}`)}</span>
          <kbd className="rounded-md border bg-well px-2 py-0.5 font-mono text-xs text-muted-foreground">{shortcutLabel(name, t)}</kbd>
        </div>
      ))}
    </Card>
  );
}

export function SettingsPanel() {
  const [section, setSection] = useState<Section>("models");
  const t = useT();
  return (
    <section className="flex min-h-0 flex-1">
      <nav className="flex w-40 flex-none flex-col gap-0.5 border-r p-2.5">
        {SECTIONS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            aria-current={section === id ? "page" : undefined}
            className={cn(
              "flex h-8 items-center gap-2.5 rounded-md px-2.5 text-left text-[13px] transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
              section === id ? "bg-accent font-medium text-foreground" : "text-fog hover:bg-muted hover:text-foreground",
            )}
            onClick={() => setSection(id)}
          >
            <Icon className="size-4 flex-none" />
            <span className="truncate">{t(label)}</span>
          </button>
        ))}
        <span className="flex-1" />
        <Button variant="ghost" size="sm" className="justify-start gap-2.5 px-2.5 font-normal text-fog hover:text-signal" title={t("bar.quit")} onClick={() => void native.quit()}>
          <Power />
          <span className="truncate">{t("settings.quit")}</span>
        </Button>
      </nav>
      <div className="scroll">
        {section === "models" && <Models />}
        {section === "speech" && <Speech />}
        {section === "languages" && <LanguageSettings />}
        {section === "meetings" && <Meetings />}
        {section === "library" && <LibrarySettings />}
        {section === "displays" && <Displays />}
        {section === "shortcuts" && <Shortcuts />}
      </div>
    </section>
  );
}
