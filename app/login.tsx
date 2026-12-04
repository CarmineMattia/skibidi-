/**
 * Login Screen
 * Cliente: «Continua con Google» e «Accedi via email» (magic link, senza password).
 * Facebook è predisposto ma spento.
 * Un login admin con email+password esiste solo dietro flag
 * (EXPO_PUBLIC_ENABLE_ADMIN_PASSWORD_LOGIN) ed è raggiungibile da /login?admin=1.
 */

import { useHydratedSearchParams } from '@/lib/hooks/useHydrated';
import { Button } from '@/components/ui/Button';
import { BRAND, BRAND_LOGO } from '@/lib/data/brand';
import { MAGIC_LINK_BUTTON_LABEL, MAGIC_LINK_SENT_COPY } from '@/lib/auth/customerLogin';
import {
  ADMIN_PASSWORD_LOGIN_ENABLED,
  FACEBOOK_LOGIN_ENABLED,
  useAuth,
  type OAuthProviderId,
} from '@/lib/stores/AuthContext';
import { FontAwesome } from '@expo/vector-icons';
import { useEffect, useState } from 'react';
import { Image, KeyboardAvoidingView, Platform, Pressable, Text, TextInput, View } from 'react-native';

function getOAuthErrorMessage(error: unknown): string {
  const err = error as { message?: string };
  const msg = err?.message?.toLowerCase() ?? '';
  if (msg.includes('provider is not enabled') || msg.includes('unsupported provider')) {
    return 'Accesso con Google non ancora attivo. Riprova più tardi.';
  }
  if (msg.includes('network') || msg.includes('fetch')) {
    return 'Errore di connessione. Riprova.';
  }
  return err?.message || 'Si è verificato un errore. Riprova.';
}

function getMagicLinkErrorMessage(error: unknown): string {
  const err = error as { message?: string };
  const msg = err?.message?.toLowerCase() ?? '';
  if (msg.includes('email valida') || msg.includes('ritorno non valido')) {
    return err?.message || 'Inserisci un’email valida.';
  }
  if (msg.includes('tenere da parte') || msg.includes('checkout_stash')) {
    return 'Non siamo riusciti a tenere da parte il carrello. Riprova, oppure continua con Google.';
  }
  if (
    msg.includes('provider') ||
    msg.includes('signups not allowed') ||
    msg.includes('not allowed') ||
    msg.includes('otp')
  ) {
    return 'L’accesso via email non è ancora attivo su questo ambiente. Puoi continuare con Google.';
  }
  if (msg.includes('rate') || msg.includes('too many') || msg.includes('limit')) {
    return 'Troppi tentativi. Aspetta un momento e riprova, oppure continua con Google.';
  }
  if (msg.includes('network') || msg.includes('fetch')) {
    return 'Errore di connessione. Riprova.';
  }
  return 'Non siamo riusciti a inviare il link. Riprova, oppure continua con Google.';
}

export default function LoginScreen() {
  const params = useHydratedSearchParams<{ admin?: string }>();
  const showAdminLogin = ADMIN_PASSWORD_LOGIN_ENABLED && params.admin === '1';

  const [isLoading, setIsLoading] = useState(false);
  const [emailSending, setEmailSending] = useState(false);
  const [emailSent, setEmailSent] = useState(false);
  const [magicEmail, setMagicEmail] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');

  const { signInWithOAuth, signInWithMagicLink, signInAdminWithPassword } = useAuth();

  // Errori di ritorno dal provider OAuth (es. accesso negato) arrivano nell'URL
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const loc = globalThis?.window?.location;
    if (!loc) return;
    const all = `${loc.search}&${loc.hash.replace(/^#/, '')}`;
    const p = new URLSearchParams(all);
    const description = p.get('error_description');
    if (p.get('error') || description) {
      setErrorMessage(
        p.get('error') === 'access_denied'
          ? 'Accesso annullato. Riprova con il tuo account Google.'
          : description || 'Accesso non riuscito. Riprova.'
      );
      globalThis.window.history.replaceState(null, '', loc.pathname);
    }
  }, []);

  const handleOAuth = async (provider: OAuthProviderId) => {
    setErrorMessage(null);
    setIsLoading(true);
    try {
      await signInWithOAuth(provider);
      // Web: la pagina viene rediretta al provider. Nativo: onAuthStateChange
      // aggiorna la sessione e l'AuthGuard porta al menu.
    } catch (error) {
      console.error('OAuth error:', error);
      setErrorMessage(getOAuthErrorMessage(error));
    } finally {
      if (Platform.OS !== 'web') setIsLoading(false);
    }
  };

  const handleMagicLink = async () => {
    setErrorMessage(null);
    setEmailSent(false);
    setEmailSending(true);
    try {
      await signInWithMagicLink(magicEmail);
      setEmailSent(true);
    } catch (error) {
      console.error('Magic link error:', error);
      setErrorMessage(getMagicLinkErrorMessage(error));
    } finally {
      setEmailSending(false);
    }
  };

  const handleAdminLogin = async () => {
    setErrorMessage(null);
    if (!adminEmail.trim() || !adminPassword) {
      setErrorMessage('Inserisci email e password');
      return;
    }
    setIsLoading(true);
    try {
      await signInAdminWithPassword(adminEmail, adminPassword);
    } catch (error: any) {
      setErrorMessage(error?.message || 'Accesso non riuscito.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      className="flex-1 bg-background"
    >
      <View className="flex-1 justify-center px-8">
        <View className="items-center mb-8">
          <Image
            source={BRAND_LOGO}
            style={{ width: 128, height: 64, marginBottom: 12 }}
            resizeMode="contain"
            accessibilityLabel={BRAND.name}
          />
          <Text className="text-foreground font-bold text-4xl mb-2">{BRAND.name}</Text>
          <Text className="text-muted-foreground text-lg">{BRAND.tagline}</Text>
        </View>

        <View className="bg-card rounded-2xl p-6 border border-border shadow-lg mb-6">
          <Text className="text-card-foreground font-semibold text-xl mb-2">Accedi</Text>
          <Text className="text-muted-foreground text-sm mb-6">
            Per ordinare serve un account. Continua con Google, oppure accedi via email: ti inviamo un link, senza password.
          </Text>

          {errorMessage && (
            <View className="bg-destructive/10 border border-destructive/20 p-3 rounded-lg mb-4 flex-row items-center gap-2">
              <FontAwesome name="exclamation-circle" size={16} color="#ef4444" />
              <Text className="text-destructive text-sm font-medium flex-1">{errorMessage}</Text>
            </View>
          )}

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Continua con Google"
            onPress={() => handleOAuth('google')}
            disabled={isLoading}
            className="flex-row items-center justify-center gap-3 rounded-xl border border-border bg-white px-4 py-3 active:opacity-80"
          >
            <FontAwesome name="google" size={18} color="#4285F4" />
            <Text className="text-base font-semibold text-gray-900">
              {isLoading ? 'Reindirizzamento…' : 'Continua con Google'}
            </Text>
          </Pressable>

          <Text className="text-muted-foreground text-xs text-center my-4">oppure</Text>

          {emailSent ? (
            <View className="bg-[#f3dabb] border border-[#e1a255]/60 p-3 rounded-lg">
              <Text className="text-sm font-semibold text-[#271d19]">
                {MAGIC_LINK_SENT_COPY}
              </Text>
            </View>
          ) : (
            <View>
              <TextInput
                className="bg-background border border-border rounded-lg px-4 py-3 text-foreground mb-3"
                placeholder="La tua email"
                accessibilityLabel="Email per il link di accesso"
                value={magicEmail}
                onChangeText={setMagicEmail}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="email-address"
                inputMode="email"
                autoComplete="email"
                editable={!emailSending}
                onSubmitEditing={() => {
                  void handleMagicLink();
                }}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={MAGIC_LINK_BUTTON_LABEL}
                onPress={() => {
                  void handleMagicLink();
                }}
                disabled={emailSending}
                className="flex-row items-center justify-center gap-3 rounded-xl bg-[#8d171e] px-4 py-3 active:opacity-80"
              >
                <FontAwesome name="envelope" size={16} color="#ffffff" />
                <Text className="text-base font-semibold text-white">
                  {emailSending ? 'Invio del link…' : MAGIC_LINK_BUTTON_LABEL}
                </Text>
              </Pressable>
            </View>
          )}

          {FACEBOOK_LOGIN_ENABLED && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Continua con Facebook"
              onPress={() => handleOAuth('facebook')}
              disabled={isLoading}
              className="mt-3 flex-row items-center justify-center gap-3 rounded-xl bg-[#1877F2] px-4 py-3 active:opacity-80"
            >
              <FontAwesome name="facebook" size={18} color="#ffffff" />
              <Text className="text-base font-semibold text-white">Continua con Facebook</Text>
            </Pressable>
          )}

          <Text className="text-muted-foreground text-xs text-center mt-4">
            Il pagamento avviene in cassa al ritiro.
          </Text>
        </View>

        {showAdminLogin && (
          <View className="bg-card rounded-2xl p-6 border border-border mb-6">
            <Text className="text-card-foreground font-semibold text-base mb-3">Accesso amministratore</Text>
            <TextInput
              className="bg-background border border-border rounded-lg px-4 py-3 text-foreground mb-3"
              placeholder="Email admin"
              value={adminEmail}
              onChangeText={setAdminEmail}
              autoCapitalize="none"
              keyboardType="email-address"
              editable={!isLoading}
            />
            <TextInput
              className="bg-background border border-border rounded-lg px-4 py-3 text-foreground mb-3"
              placeholder="Password"
              value={adminPassword}
              onChangeText={setAdminPassword}
              secureTextEntry
              editable={!isLoading}
              onSubmitEditing={handleAdminLogin}
            />
            <Button
              title={isLoading ? 'Accesso in corso...' : 'Accedi come admin'}
              variant="default"
              size="lg"
              onPress={handleAdminLogin}
              className="w-full"
              disabled={isLoading}
            />
          </View>
        )}
      </View>
    </KeyboardAvoidingView>
  );
}
