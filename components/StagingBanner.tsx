import { isStagingDeployment } from '@/lib/config/runtimeEnv';
import { Text, View } from 'react-native';

/** Striscia fissa. Non intercetta i tap. */
export function StagingBanner() {
  if (!isStagingDeployment()) return null;
  return (
    <View pointerEvents="none" className="absolute top-1 left-0 right-0 z-50 items-center">
      <Text className="overflow-hidden rounded-full bg-amber-400 px-3 py-1 text-[11px] font-black tracking-widest text-black">
        STAGING · dati finti
      </Text>
    </View>
  );
}
