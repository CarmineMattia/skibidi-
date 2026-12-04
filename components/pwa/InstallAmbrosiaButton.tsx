import { useHydrated } from '@/lib/hooks/useHydrated';
import {
  INSTALL_AMBROSIA_LABEL,
  hasInstallPrompt,
  installHintWhenUnavailable,
  isInstalledPwa,
  promptAmbrosiaInstall,
  subscribeInstallPrompt,
} from '@/lib/pwa/installAmbrosia';
import { FontAwesome } from '@expo/vector-icons';
import { useEffect, useState } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';

/**
 * Pulsante di installazione della web app. Su telefono nativo non compare:
 * l’installazione è del sito, non di un altro prodotto.
 */
export function InstallAmbrosiaButton() {
  const hydrated = useHydrated();
  const [installed, setInstalled] = useState(false);
  const [hint, setHint] = useState<string | null>(null);
  const [, setPromptTick] = useState(0);

  useEffect(() => {
    if (!hydrated || Platform.OS !== 'web') return;
    setInstalled(isInstalledPwa());
    return subscribeInstallPrompt(() => {
      setInstalled(isInstalledPwa());
      setPromptTick((tick) => tick + 1);
    });
  }, [hydrated]);

  if (!hydrated || Platform.OS !== 'web' || installed) return null;

  const onPress = async () => {
    setHint(null);
    if (!hasInstallPrompt()) {
      setHint(installHintWhenUnavailable());
      return;
    }
    const outcome = await promptAmbrosiaInstall();
    if (outcome === 'unavailable') setHint(installHintWhenUnavailable());
    if (outcome === 'dismissed') setHint('Installazione annullata. Puoi riprovare quando vuoi.');
  };

  return (
    <View className="border-b border-[#8d171e]/10 bg-[#fff9f1] px-3 py-2">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={INSTALL_AMBROSIA_LABEL}
        onPress={() => {
          void onPress();
        }}
        className="flex-row items-center gap-2 self-start rounded-lg border border-[#8d171e]/25 bg-white px-3 py-2 active:opacity-80"
      >
        <FontAwesome name="download" size={14} color="#8d171e" />
        <Text className="text-sm font-bold text-[#8d171e]">{INSTALL_AMBROSIA_LABEL}</Text>
      </Pressable>
      {hint ? <Text className="mt-1 text-xs leading-5 text-[#65554c]">{hint}</Text> : null}
    </View>
  );
}
