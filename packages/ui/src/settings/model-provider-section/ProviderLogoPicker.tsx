import { useCallback, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import type { ProviderConfigObject } from "@raspberrycode/provider";
import { RotateCcwIcon, UploadIcon } from "lucide-react";
import {
  TID_MODEL_PROVIDER_LOGO_ICON_OPTION,
  TID_MODEL_PROVIDER_LOGO_PICKER,
  TID_MODEL_PROVIDER_LOGO_RESET_BUTTON,
  TID_MODEL_PROVIDER_LOGO_TRIGGER,
  TID_MODEL_PROVIDER_LOGO_UPLOAD_BUTTON,
  TID_MODEL_PROVIDER_LOGO_URL_APPLY_BUTTON,
  TID_MODEL_PROVIDER_LOGO_URL_INPUT,
  testId,
} from "@raspberrycode/shared/test-ids";
import { Button } from "@/components/ui/button.js";
import { Input } from "@/components/ui/input.js";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover.js";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs.js";
import { cn } from "@/components/lib/utils.js";
import { useRaspberryCodeIntl } from "@/i18n/IntlProvider.js";
import { BUILTIN_PROVIDER_LOGO_KEYS, PROVIDER_ICON_LIBRARY, ProviderLogo } from "./ProviderLogo.js";
import {
  PROVIDER_LOGO_UPLOAD_ACCEPT,
  ProviderLogoUploadFailure,
  normalizeProviderLogoUrl,
  readProviderLogoFile,
  resolveProviderLogoUploadError,
} from "./providerLogoImage.js";

type ProviderLogoValue = ProviderConfigObject["logo"];

export function ProviderLogoPicker({
  logo,
  onChange,
}: {
  logo?: ProviderLogoValue;
  onChange: (logo: ProviderLogoValue) => void | Promise<void>;
}) {
  const { intl } = useRaspberryCodeIntl();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [urlValue, setUrlValue] = useState(logo?.type === "url" ? logo.url : "");
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleOpenChange = useCallback(
    (nextOpen: boolean) => {
      setOpen(nextOpen);
      if (nextOpen) {
        setError(null);
        setUrlValue(logo?.type === "url" ? logo.url : "");
      }
    },
    [logo],
  );

  const saveLogo = useCallback(
    async (nextLogo: ProviderLogoValue) => {
      setError(null);
      try {
        await onChange(nextLogo);
        setOpen(false);
        return true;
      } catch {
        setError(intl.formatMessage({ id: "settings.modelProvider.logoPicker.saveFailed" }));
        return false;
      }
    },
    [intl, onChange],
  );

  const handleSelect = useCallback(
    async (nextLogo: ProviderLogoValue) => {
      if (busy) return;
      setBusy(true);
      try {
        await saveLogo(nextLogo);
      } finally {
        setBusy(false);
      }
    },
    [busy, saveLogo],
  );

  const handleFileChange = useCallback(
    async (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (!file || busy) return;
      const uploadError = resolveProviderLogoUploadError(file);
      if (uploadError) {
        setError(
          intl.formatMessage({
            id: `settings.modelProvider.logoPicker.uploadError.${uploadError}`,
          }),
        );
        return;
      }
      setBusy(true);
      setError(null);
      try {
        const nextLogo = await readProviderLogoFile(file);
        await saveLogo(nextLogo);
      } catch (uploadFailure) {
        const code =
          uploadFailure instanceof ProviderLogoUploadFailure
            ? uploadFailure.code
            : "processing-failed";
        setError(
          intl.formatMessage({ id: `settings.modelProvider.logoPicker.uploadError.${code}` }),
        );
      } finally {
        setBusy(false);
      }
    },
    [busy, intl, saveLogo],
  );

  const handleUrlSubmit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (busy) return;
      const normalized = normalizeProviderLogoUrl(urlValue);
      if (!normalized) {
        setError(intl.formatMessage({ id: "settings.modelProvider.logoPicker.urlInvalid" }));
        return;
      }
      setBusy(true);
      try {
        await saveLogo({ type: "url", url: normalized });
      } finally {
        setBusy(false);
      }
    },
    [busy, intl, saveLogo, urlValue],
  );

  const handleReset = useCallback(() => {
    void handleSelect(null);
  }, [handleSelect]);

  const isSelectedIcon = (key: string) => logo?.type === "icon" && logo.key === key;
  const isSelectedBuiltin = (key: string) => logo?.type === "builtin" && logo.key === key;
  const hasLogo = logo != null;
  const defaultTab = logo?.type === "url" ? "url" : logo?.type === "data" ? "upload" : "icons";

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-testid={TID_MODEL_PROVIDER_LOGO_TRIGGER}
          aria-label={intl.formatMessage({ id: "settings.modelProvider.logoPicker.trigger" })}
          className="inline-flex size-6 shrink-0 items-center justify-center rounded-md border border-transparent transition-colors outline-none hover:border-border hover:bg-hover focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20"
        >
          <ProviderLogo logo={logo} className="size-5" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-80 max-w-[calc(100vw-2rem)] gap-3"
        data-testid={TID_MODEL_PROVIDER_LOGO_PICKER}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-ui-base font-medium text-foreground">
            {intl.formatMessage({ id: "settings.modelProvider.logoPicker.title" })}
          </span>
          {hasLogo ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-testid={TID_MODEL_PROVIDER_LOGO_RESET_BUTTON}
              disabled={busy}
              onClick={handleReset}
            >
              <RotateCcwIcon className="size-3.5" aria-hidden="true" />
              {intl.formatMessage({ id: "settings.modelProvider.logoPicker.reset" })}
            </Button>
          ) : null}
        </div>

        <Tabs defaultValue={defaultTab} className="gap-3" onValueChange={() => setError(null)}>
          <TabsList className="w-full">
            <TabsTrigger value="icons" className="flex-1">
              {intl.formatMessage({ id: "settings.modelProvider.logoPicker.tab.icons" })}
            </TabsTrigger>
            <TabsTrigger value="upload" className="flex-1">
              {intl.formatMessage({ id: "settings.modelProvider.logoPicker.tab.upload" })}
            </TabsTrigger>
            <TabsTrigger value="url" className="flex-1">
              {intl.formatMessage({ id: "settings.modelProvider.logoPicker.tab.url" })}
            </TabsTrigger>
          </TabsList>

          <TabsContent value="icons" className="max-h-64 overflow-y-auto pr-1">
            <div className="space-y-3">
              <div>
                <div className="mb-1.5 text-ui-sm text-foreground-subtle">
                  {intl.formatMessage({ id: "settings.modelProvider.logoPicker.genericIcons" })}
                </div>
                <div className="grid grid-cols-6 gap-1.5">
                  {PROVIDER_ICON_LIBRARY.map(({ key, Icon }) => (
                    <button
                      key={key}
                      type="button"
                      data-testid={testId(TID_MODEL_PROVIDER_LOGO_ICON_OPTION, key)}
                      aria-label={intl.formatMessage(
                        { id: "settings.modelProvider.logoPicker.iconOption" },
                        { name: key },
                      )}
                      aria-pressed={isSelectedIcon(key)}
                      title={key}
                      disabled={busy}
                      onClick={() => void handleSelect({ type: "icon", key })}
                      className={cn(
                        "flex size-9 items-center justify-center rounded-lg border transition-colors outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20 disabled:opacity-60",
                        isSelectedIcon(key)
                          ? "border-ring bg-selected text-foreground"
                          : "border-transparent text-foreground-subtle hover:border-border hover:bg-hover hover:text-foreground",
                      )}
                    >
                      <Icon className="size-4" aria-hidden="true" />
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <div className="mb-1.5 text-ui-sm text-foreground-subtle">
                  {intl.formatMessage({ id: "settings.modelProvider.logoPicker.brandIcons" })}
                </div>
                <div className="grid grid-cols-6 gap-1.5">
                  {BUILTIN_PROVIDER_LOGO_KEYS.map((key) => (
                    <button
                      key={key}
                      type="button"
                      data-testid={testId(TID_MODEL_PROVIDER_LOGO_ICON_OPTION, key)}
                      aria-label={intl.formatMessage(
                        { id: "settings.modelProvider.logoPicker.brandOption" },
                        { name: key },
                      )}
                      aria-pressed={isSelectedBuiltin(key)}
                      title={key}
                      disabled={busy}
                      onClick={() => void handleSelect({ type: "builtin", key })}
                      className={cn(
                        "flex size-9 items-center justify-center rounded-lg border transition-colors outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20 disabled:opacity-60",
                        isSelectedBuiltin(key)
                          ? "border-ring bg-selected text-foreground"
                          : "border-transparent text-foreground-subtle hover:border-border hover:bg-hover hover:text-foreground",
                      )}
                    >
                      <ProviderLogo logo={{ type: "builtin", key }} className="size-5" />
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </TabsContent>

          <TabsContent value="upload" className="space-y-2">
            <input
              ref={fileInputRef}
              type="file"
              accept={PROVIDER_LOGO_UPLOAD_ACCEPT}
              className="hidden"
              onChange={(event) => void handleFileChange(event)}
            />
            <Button
              type="button"
              variant="outline"
              size="lg"
              className="w-full"
              data-testid={TID_MODEL_PROVIDER_LOGO_UPLOAD_BUTTON}
              disabled={busy}
              onClick={() => fileInputRef.current?.click()}
            >
              <UploadIcon className="size-4" aria-hidden="true" />
              {intl.formatMessage({
                id: busy
                  ? "settings.modelProvider.logoPicker.processing"
                  : "settings.modelProvider.logoPicker.uploadAction",
              })}
            </Button>
            <p className="text-ui-sm text-foreground-subtle">
              {intl.formatMessage({ id: "settings.modelProvider.logoPicker.uploadHint" })}
            </p>
          </TabsContent>

          <TabsContent value="url" className="space-y-2">
            <form
              className="flex items-center gap-2"
              onSubmit={(event) => void handleUrlSubmit(event)}
            >
              <Input
                type="text"
                inputMode="url"
                size="lg"
                data-testid={TID_MODEL_PROVIDER_LOGO_URL_INPUT}
                value={urlValue}
                placeholder={intl.formatMessage({
                  id: "settings.modelProvider.logoPicker.urlPlaceholder",
                })}
                onChange={(event) => {
                  setUrlValue(event.target.value);
                  setError(null);
                }}
              />
              <Button
                type="submit"
                variant="secondary"
                size="lg"
                data-testid={TID_MODEL_PROVIDER_LOGO_URL_APPLY_BUTTON}
                disabled={busy}
              >
                {intl.formatMessage({ id: "settings.modelProvider.logoPicker.urlApply" })}
              </Button>
            </form>
            <p className="text-ui-sm text-foreground-subtle">
              {intl.formatMessage({ id: "settings.modelProvider.logoPicker.urlHint" })}
            </p>
          </TabsContent>
        </Tabs>

        {error ? (
          <p role="alert" className="text-ui-sm text-destructive">
            {error}
          </p>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
