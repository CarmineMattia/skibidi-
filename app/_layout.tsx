import FontAwesome from '@expo/vector-icons/FontAwesome';
import { DarkTheme, DefaultTheme, ThemeProvider } from '@react-navigation/native';
import { useFonts } from 'expo-font';
import { Stack, useRouter, useSegments } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import 'react-native-reanimated';

import { useColorScheme } from '@/components/useColorScheme';
import { QueryProvider } from '@/lib/api/QueryProvider';
import { CartProvider } from '@/lib/stores/CartContext';
import { AppSettingsProvider } from '@/lib/stores/AppSettingsContext';
import { AuthProvider, useAuth } from '@/lib/stores/AuthContext';
import { FiscalProvider } from '@/lib/stores/FiscalContext';
import { TenantProvider } from '@/lib/stores/TenantContext';
import { MenuPricingProvider } from '@/lib/stores/MenuPricingContext';
import { OfflineQueueProvider, OfflineIndicator } from '@/lib/hooks/useOfflineQueue';
import { OrderNotificationProvider } from '@/lib/stores/OrderNotificationContext';
import { isEmailLinkRedirect } from '@/lib/auth/authRedirect';
import { claimCheckoutStash, type ClaimedCheckout } from '@/lib/auth/checkoutStash';
import { authReturnForSegment, consumeAuthReturn, rememberAuthReturn, type CheckoutReturnPath } from '@/lib/auth/customerLogin';
import { useCart } from '@/lib/stores/CartContext';
import { bootAmbrosiaInstall } from '@/lib/pwa/installAmbrosia';
import { consumeWhatsAppOrder } from '@/lib/utils/whatsappOrder';

// Import global CSS for NativeWind
import '../global.css';

export {
  // Catch any errors thrown by the Layout component.
  ErrorBoundary,
} from 'expo-router';
export const unstable_settings = {
  // Ensure that reloading on `/modal` keeps a back button present.
  initialRouteName: '(tabs)',
};

// Prevent the splash screen from auto-hiding before asset loading is complete.
SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const [loaded, error] = useFonts({
    SpaceMono: require('../assets/fonts/SpaceMono-Regular.ttf'),
    ...FontAwesome.font,
  });

  // Expo Router uses Error Boundaries to catch errors in the navigation tree.
  useEffect(() => {
    if (error) throw error;
  }, [error]);

  useEffect(() => {
    bootAmbrosiaInstall();
  }, []);

  useEffect(() => {
    if (loaded) {
      SplashScreen.hideAsync();
    }
  }, [loaded]);

  // Native: hold rendering behind the splash screen until fonts are ready.
  // Web: paint immediately — the UI uses the system font stack, so blocking
  // the statically-rendered page on the icon font download would blank the
  // first viewport for no visual benefit (icons swap in when ready).
  if (!loaded && Platform.OS !== 'web') {
    return null;
  }

  return <RootLayoutNav />;
}

function RootLayoutNav() {
  const colorScheme = useColorScheme();

  return (
    <QueryProvider>
      <TenantProvider>
        <MenuPricingProvider>
        <AppSettingsProvider>
          <FiscalProvider>
            <OfflineQueueProvider>
              <AuthProvider>
                <OrderNotificationProvider>
                  <CartProvider>
                    <ThemeProvider value={colorScheme === 'dark' ? DarkTheme : DefaultTheme}>
                      <AuthGuard>
                        <Stack
                          screenOptions={{
                            // L'header calcola maxWidth del titolo dalla larghezza della finestra,
                            // che nell'HTML statico è 0: valore fisso per evitare React #418.
                            // Su web lo stack usa l'header JS, che accetta questa opzione (non tipizzata in native-stack).
                            ...({ headerTitleContainerStyle: { maxWidth: '100%' } } as object),
                          }}
                        >
                          <Stack.Screen name="login" options={{ headerShown: false }} />
                          <Stack.Screen name="ordine-whatsapp" options={{ title: 'Carrello WhatsApp' }} />
                          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
                          <Stack.Screen name="admin-options" options={{ headerShown: false }} />
                          <Stack.Screen name="commission-summary" options={{ headerShown: false, title: 'Resoconto commissioni' }} />
                          <Stack.Screen
                            name="modal"
                            options={{
                              headerShown: true,
                              title: 'Checkout',
                              presentation: 'card',
                              animation: 'slide_from_right',
                            }}
                          />
                          <Stack.Screen
                            name="one-screen-checkout"
                            options={{
                              headerShown: true,
                              title: 'Checkout',
                              presentation: 'card',
                            }}
                          />
                          <Stack.Screen name="order-success" options={{ headerShown: false }} />
                          <Stack.Screen name="rewards" options={{ headerShown: false }} />
                          <Stack.Screen name="offers" options={{ headerShown: false }} />
                        </Stack>
                      </AuthGuard>
                    </ThemeProvider>
                  </CartProvider>
                </OrderNotificationProvider>
              </AuthProvider>
            </OfflineQueueProvider>
          </FiscalProvider>
        </AppSettingsProvider>
        </MenuPricingProvider>
      </TenantProvider>
    </QueryProvider>
  );
}

/**
 * Authentication Guard
 * - Il menu resta navigabile senza login.
 * - Checkout/ordine richiedono un utente loggato: altrimenti /login.
 * - Google, nello stesso browser, riapre il checkout salvato in locale.
 * - Il magic link, anche in un altro browser, riprende il carrello tenuto
 *   da parte per quell'email e riapre /modal o /one-screen-checkout.
 * - Gli utenti già autenticati non restano sulla pagina di login.
 */
const ORDER_ROUTES = new Set(['modal', 'one-screen-checkout']);

function replaceAfterLogin(
  router: ReturnType<typeof useRouter>,
  next: CheckoutReturnPath | null
) {
  if (next === '/modal') {
    router.replace('/modal');
  } else if (next === '/one-screen-checkout') {
    router.replace('/one-screen-checkout');
  } else {
    router.replace('/(tabs)/menu');
  }
}

function AuthGuard({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isLoading } = useAuth();
  const { replaceCart } = useCart();
  const segments = useSegments();
  const router = useRouter();
  const whatsappOnce = useRef<string | null | undefined>(undefined);
  const claimOnce = useRef<Promise<ClaimedCheckout | null> | null>(null);
  const chosen = useRef<CheckoutReturnPath | 'whatsapp' | null | undefined>(undefined);

  useEffect(() => {
    if (isLoading) return; // Wait for auth to initialize

    const first = segments[0] as string | undefined;
    if (first !== 'login') {
      chosen.current = undefined;
      claimOnce.current = null;
      whatsappOnce.current = undefined;
    }
    if (isAuthenticated && first === 'login') {
      let cancelled = false;
      const replay = (next: CheckoutReturnPath | 'whatsapp' | null) => {
        if (next === 'whatsapp' && whatsappOnce.current) {
          router.replace({ pathname: '/ordine-whatsapp', params: { righe: whatsappOnce.current } });
          return;
        }
        replaceAfterLogin(router, next === 'whatsapp' ? null : next);
      };
      (async () => {
        if (chosen.current !== undefined) {
          replay(chosen.current);
          return;
        }
        if (whatsappOnce.current === undefined) {
          whatsappOnce.current = consumeWhatsAppOrder();
        }
        if (!claimOnce.current) {
          claimOnce.current = isEmailLinkRedirect()
            ? claimCheckoutStash().catch(() => null)
            : Promise.resolve(null);
        }
        const claimed = await claimOnce.current;
        if (cancelled || chosen.current !== undefined) {
          if (chosen.current !== undefined) replay(chosen.current);
          return;
        }
        const whatsappOrder = whatsappOnce.current;
        if (claimed && !whatsappOrder) replaceCart(claimed.items);
        if (whatsappOrder) {
          chosen.current = 'whatsapp';
          replay('whatsapp');
          return;
        }
        const local = consumeAuthReturn();
        const next = claimed?.returnPath ?? local;
        chosen.current = next;
        replaceAfterLogin(router, next);
      })();
      return () => {
        cancelled = true;
      };
    }
    if (!isAuthenticated && first && ORDER_ROUTES.has(first)) {
      const checkout = authReturnForSegment(first);
      if (checkout) rememberAuthReturn(checkout);
      router.replace('/login');
    }
  }, [isAuthenticated, isLoading, segments, router, replaceCart]);

  return <>{children}</>;
}
