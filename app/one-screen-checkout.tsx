/**
 * One-Screen Checkout
 * Consolidates the entire checkout (order type, customer details, payment)
 * into a single screen so an order can be placed with the minimum number of
 * clicks. It reuses the same order-creation pipeline as the multi-step modal
 * checkout (useCreateOrder + pagamento alla cassa).
 */

import { Button } from '@/components/ui/Button';
import { PageTitle } from '@/components/ui/PageTitle';
import { TurnstileWidget } from '@/components/features/TurnstileWidget';
import { isAntiabuseError } from '@/lib/utils/antiabuse';
import { isOrderLineError } from '@/lib/utils/orderLineErrors';
import { PointsRequestToggle } from '@/components/features/loyalty/PointsRequestToggle';
import { useCreateOrder } from '@/lib/hooks/useCreateOrder';
import {
  assessPickup,
  customerHoursNotice,
  formatPickupLabel,
  fulfillmentNoteToken,
  isOrderHoursError,
  listPickupSlots,
  pickupSchedulingBase,
} from '@/lib/checkout/adminHours';
import { useAppSettings } from '@/lib/stores/AppSettingsContext';
import { useLoyaltySummary } from '@/lib/hooks/useLoyalty';
import { loyaltyUserMessage } from '@/lib/loyalty/errors';
import { canRequestPoints, clampPointsRequest, maxRedeemablePoints } from '@/lib/loyalty/points';
import { useAuth } from '@/lib/stores/AuthContext';
import { useOrderSubmissionGuard } from '@/lib/hooks/useOrderSubmissionGuard';
import {
  finalizeDeliveryAddress,
  getDeliveryZoneMessage,
  isAddressInDeliveryZone,
  looksLikeOutOfDeliveryZone,
} from '@/lib/utils/deliveryZone';
import { PAY_AT_TILL_LABEL_IT, PAY_AT_TILL_METHOD, PAY_AT_TILL_NOTE } from '@/lib/payments/payAtTill';
import { getCartItemUnitPrice, useCart } from '@/lib/stores/CartContext';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

type OrderType = 'eat_in' | 'take_away' | 'delivery';

const ORDER_TYPE_OPTIONS: { value: OrderType; label: string }[] = [
  { value: 'eat_in', label: 'Da mangiare al locale' },
  { value: 'take_away', label: 'Asporto' },
  { value: 'delivery', label: 'Consegna a domicilio' },
];

export default function OneScreenCheckout() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { items, totalAmount, clearCart, removeProductLines } = useCart();
  const { profile, isAuthenticated } = useAuth();
  const createOrder = useCreateOrder();
  const {
    acceptingOrders,
    ordersPausedUntil,
    businessHours,
    orderWindowMinutes,
    disabledTimeSlots,
    refreshOrderSettings,
    language,
  } = useAppSettings();
  const refreshSettingsRef = useRef(refreshOrderSettings);
  refreshSettingsRef.current = refreshOrderSettings;
  const confirmLockRef = useRef(false);
  const loyalty = useLoyaltySummary(isAuthenticated && profile?.role === 'customer');
  const [pointsRequested, setPointsRequested] = useState(0);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);

  const [orderType, setOrderType] = useState<OrderType>('take_away');
  const [fulfillmentMode, setFulfillmentMode] = useState<'asap' | 'scheduled'>('asap');
  const [selectedSlotIso, setSelectedSlotIso] = useState<string | null>(null);
  const schedulingBase = useMemo(
    () => pickupSchedulingBase(new Date(), orderWindowMinutes),
    [orderWindowMinutes, businessHours, acceptingOrders, ordersPausedUntil]
  );
  const openSlots = useMemo(
    () => listPickupSlots(schedulingBase, orderWindowMinutes, businessHours)
      .filter((slot) => !disabledTimeSlots.includes(slot.key)),
    [schedulingBase, orderWindowMinutes, businessHours, disabledTimeSlots]
  );
  const selectedIso = fulfillmentMode === 'scheduled' && selectedSlotIso
    ? selectedSlotIso
    : openSlots[0]?.iso ?? null;

  useEffect(() => {
    void refreshSettingsRef.current().catch(() => undefined);
  }, []);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const { isProcessing, start, complete } = useOrderSubmissionGuard();
  const [submissionError, setSubmissionError] = useState<string | null>(null);

  const canSubmit = items.length > 0 && !isProcessing;
  const showPoints = canRequestPoints({
    authenticated: isAuthenticated,
    role: profile?.role,
    enabled: loyalty.data?.enabled === true,
  });
  const pointsMax = loyalty.data
    ? maxRedeemablePoints(loyalty.data.balance, loyalty.data.pointsPerRedeemUnit, totalAmount, loyalty.data.redeemValueEur)
    : 0;


  const handleSubmit = useCallback(async () => {
    if (items.length === 0) {
      setSubmissionError('Carrello vuoto: aggiungi dei prodotti prima di procedere.');
      return;
    }
    if (!customerName.trim() || customerPhone.trim().length < 8) {
      setSubmissionError('Inserisci il nome e un numero di telefono valido.');
      return;
    }
    if (orderType === 'delivery' && !deliveryAddress.trim()) {
      setSubmissionError('Inserisci l\u2019indirizzo di consegna.');
      return;
    }
    const resolvedDeliveryAddress = finalizeDeliveryAddress(deliveryAddress);
    if (orderType === 'delivery' && !isAddressInDeliveryZone(resolvedDeliveryAddress)) {
      setSubmissionError(getDeliveryZoneMessage('it'));
      return;
    }

    if (confirmLockRef.current) return;
    confirmLockRef.current = true;
    const checkoutLanguage = language === 'en' ? 'en' : 'it';
    try {
      let liveAccepting = acceptingOrders;
      let livePausedUntil = ordersPausedUntil;
      let liveHours = businessHours;
      let liveDisabled = disabledTimeSlots;
      let liveWindow = orderWindowMinutes;
      try {
        const live = await refreshOrderSettings();
        liveAccepting = live.acceptingOrders;
        livePausedUntil = live.ordersPausedUntil;
        liveHours = live.businessHours;
        liveDisabled = live.disabledTimeSlots;
        liveWindow = live.orderWindowMinutes;
      } catch {
        setSubmissionError(checkoutLanguage === 'en'
          ? 'Could not refresh the shop hours. Your cart is still here. Please try again.'
          : 'Impossibile aggiornare gli orari del negozio. Il carrello è ancora qui. Riprova.');
        return;
      }
      const liveBase = pickupSchedulingBase(new Date(), liveWindow);
      const liveSlots = listPickupSlots(liveBase, liveWindow, liveHours)
        .filter((slot) => !liveDisabled.includes(slot.key));
      const slotStillOpen = selectedIso !== null && liveSlots.some((slot) => slot.iso === selectedIso);
      const decision = assessPickup({
        now: new Date(),
        requested: selectedIso ? new Date(selectedIso) : new Date(),
        acceptingOrders: liveAccepting,
        ordersPausedUntil: livePausedUntil,
        businessHours: liveHours,
        disabledTimeSlots: liveDisabled,
        language: checkoutLanguage,
      });
      if (!decision.ok || !slotStillOpen || !selectedIso) {
        setSubmissionError(customerHoursNotice(
          decision.ok
            ? (checkoutLanguage === 'en'
              ? 'That pickup time is no longer available.'
              : 'Questo orario di ritiro non è più disponibile.')
            : decision.message,
          checkoutLanguage
        ));
        setSelectedSlotIso(null);
        setFulfillmentMode('asap');
        return;
      }
      const requestedIso = selectedIso;

      if (!start()) return;
      setSubmissionError(null);
      const when = new Date(requestedIso);
      const fulfillmentLabel = fulfillmentMode === 'asap'
        ? `ASAP (${formatPickupLabel(when)})`
        : formatPickupLabel(when);
      const result = await createOrder.mutateAsync({
        items,
        // Stessa nota del checkout /modal, più la fascia che il server ricontrolla.
        notes: `${PAY_AT_TILL_NOTE} | Fulfillment: ${fulfillmentLabel} | ${fulfillmentNoteToken(requestedIso)}`,
        orderType,
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim(),
        deliveryAddress:
          orderType === 'delivery' ? resolvedDeliveryAddress.trim() : undefined,
        fulfillmentMode,
        fulfillmentAt: requestedIso,
        paymentMethod: PAY_AT_TILL_METHOD,
        turnstileToken,
        pointsRequested: showPoints && loyalty.data
          ? clampPointsRequest(pointsRequested, pointsMax, loyalty.data.pointsPerRedeemUnit)
          : 0,
      });

      await complete(true);
      clearCart();
      router.replace(
        `/order-tracking?orderType=${encodeURIComponent(
          orderType
        )}&orderId=${encodeURIComponent(result.orderId)}`
      );
    } catch (error) {
      const hoursMessage = isOrderHoursError(error) && error.keepCart ? error.message : null;
      if (hoursMessage) {
        setSubmissionError(customerHoursNotice(hoursMessage, checkoutLanguage));
        setSelectedSlotIso(null);
        setFulfillmentMode('asap');
        try { await refreshOrderSettings(); } catch { /* il motivo del server resta visibile */ }
      }
      await complete(false);
      setTurnstileToken(null);
      setTurnstileResetKey((k) => k + 1);
      if (hoursMessage) return;
      console.error('Order creation failed:', error);
      // Prodotto non più disponibile / opzioni non valide: tolto dal carrello.
      if (isOrderLineError(error) && error.removeFromCart && error.productId) {
        removeProductLines(error.productId);
      }
      // Messaggio in pagina: Alert.alert non compare sul web.
      setSubmissionError(
        loyaltyUserMessage(error)
        ?? (isAntiabuseError(error)
          ? error.message
          : 'Non abbiamo ricevuto la conferma del tuo ordine. Riprova. Se il problema continua, contatta la pizzeria.')
      );
    } finally {
      confirmLockRef.current = false;
    }
  }, [
    items,
    removeProductLines,
    orderType,
    customerName,
    customerPhone,
    deliveryAddress,
    turnstileToken,
    pointsRequested,
    showPoints,
    pointsMax,
    loyalty.data,
    createOrder,
    clearCart,
    router,
    start,
    complete,
    acceptingOrders,
    ordersPausedUntil,
    businessHours,
    orderWindowMinutes,
    disabledTimeSlots,
    refreshOrderSettings,
    language,
    selectedIso,
    selectedSlotIso,
    fulfillmentMode,
  ]);

  return (
    <View className="flex-1 bg-background">
      <PageTitle page="checkout" />
      <ScrollView
        className="flex-1"
        contentContainerClassName="p-4 pb-6 gap-4"
      >
        {/* Cart summary */}
        <View className="bg-card rounded-xl p-4 gap-2">
          <Text className="text-lg font-bold">Riepilogo</Text>
          {items.length === 0 ? (
            <Text className="text-muted-foreground">Carrello vuoto</Text>
          ) : (
            items.map((item, index) => (
              <View
                key={`${item.product.id}-${index}`}
                className="flex-row justify-between"
              >
                <Text className="flex-1 mr-2">
                  {item.quantity}× {item.product.name}
                </Text>
                <Text>
                  {(getCartItemUnitPrice(item) * item.quantity).toFixed(2)}€
                </Text>
              </View>
            ))
          )}
          <View className="flex-row justify-between border-t border-border pt-2 mt-2">
            <Text className="font-bold">Totale</Text>
            <Text className="font-bold">{totalAmount.toFixed(2)}€</Text>
          </View>
        </View>

        {/* Order type */}
        <View className="gap-2">
          <Text className="font-semibold">Tipo di ordine</Text>
          <View className="flex-row flex-wrap gap-2">
            {ORDER_TYPE_OPTIONS.map((opt) => (
              <Pressable
                key={opt.value}
                onPress={() => setOrderType(opt.value)}
                className={`px-4 py-2 rounded-full border ${
                  orderType === opt.value
                    ? 'bg-primary border-primary'
                    : 'bg-card border-border'
                }`}
              >
                <Text
                  className={
                    orderType === opt.value
                      ? 'text-primary-foreground'
                      : 'text-foreground'
                  }
                >
                  {opt.label}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>

        <View className="gap-2">
          <Text className="font-semibold">Orario di ritiro</Text>
          <Text className="text-xs text-muted-foreground">
            Solo gli orari aperti in Admin. Se la pizzeria chiude o va in pausa, puoi sceglierne un altro: il carrello resta.
          </Text>
          {openSlots.length === 0 ? (
            <Text className="text-sm font-semibold text-red-700">
              Nessuna fascia aperta in questo momento.
            </Text>
          ) : (
            <View className="flex-row flex-wrap gap-2">
              {openSlots.slice(0, 8).map((slot) => {
                const selected = selectedIso === slot.iso;
                return (
                  <Pressable
                    key={slot.iso}
                    accessibilityRole="button"
                    onPress={() => {
                      setFulfillmentMode(slot.iso === openSlots[0]?.iso ? 'asap' : 'scheduled');
                      setSelectedSlotIso(slot.iso);
                      setSubmissionError(null);
                    }}
                    className={`px-4 py-2 rounded-full border ${
                      selected ? 'bg-primary border-primary' : 'bg-card border-border'
                    }`}
                  >
                    <Text className={selected ? 'text-primary-foreground font-bold' : 'text-foreground'}>
                      {slot.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          )}
        </View>

        {/* Customer details */}
        <TextInput
          className="bg-card border border-border rounded-xl px-4 py-3 text-foreground"
          placeholder="Nome"
          placeholderTextColor="#999"
          value={customerName}
          onChangeText={setCustomerName}
        />
        <TextInput
          className="bg-card border border-border rounded-xl px-4 py-3 text-foreground"
          placeholder="Telefono"
          placeholderTextColor="#999"
          value={customerPhone}
          onChangeText={setCustomerPhone}
          keyboardType="phone-pad"
        />
        {orderType === 'delivery' && (
          <View className="gap-1">
            <TextInput
              className="bg-card border border-border rounded-xl px-4 py-3 text-foreground"
              placeholder="Indirizzo a Montecchio Emilia o Villa Aiola"
              placeholderTextColor="#999"
              value={deliveryAddress}
              onChangeText={setDeliveryAddress}
            />
            {looksLikeOutOfDeliveryZone(deliveryAddress) ? (
              <Text className="text-sm font-semibold text-red-600">{getDeliveryZoneMessage('it')}</Text>
            ) : (
              <Text className="text-xs text-muted-foreground">
                {getDeliveryZoneMessage('it')}
              </Text>
            )}
          </View>
        )}

        {showPoints && loyalty.data ? (
          <PointsRequestToggle
            balance={loyalty.data.balance}
            unit={loyalty.data.pointsPerRedeemUnit}
            redeemValueEur={loyalty.data.redeemValueEur}
            maxPoints={pointsMax}
            value={pointsRequested}
            onChange={setPointsRequested}
          />
        ) : null}

        {/* Pagamento: v1 solo alla cassa */}
        <View className="gap-2">
          <Text className="font-semibold">Pagamento</Text>
          <View testID="pay-at-till-notice" className="p-4 rounded-xl border bg-primary border-primary">
            <Text className="font-bold text-primary-foreground">{PAY_AT_TILL_LABEL_IT}</Text>
            <Text className="text-xs text-primary-foreground">Contanti o carta al banco. Nessun pagamento online.</Text>
          </View>
        </View>
        <TurnstileWidget onToken={setTurnstileToken} resetKey={turnstileResetKey} />
      </ScrollView>

      {/* Confirm bar */}
      <View
        className="px-4 pt-4 bg-card border-t border-border"
        style={{ paddingBottom: insets.bottom + 16 }}
      >
        {submissionError && (
          <View accessibilityRole="alert" className="rounded-xl bg-red-50 p-3 mb-3">
            <Text className="font-bold text-red-700">Invio non confermato</Text>
            <Text className="text-red-700">{submissionError}</Text>
          </View>
        )}
        {isProcessing && (
          <View accessibilityRole="alert" className="items-center gap-2 pb-4">
            <ActivityIndicator color="#8d171e" />
            <Text className="font-bold">Invio dell’ordine in corso…</Text>
            <Text className="text-center text-sm text-muted-foreground">Attendi la conferma, senza chiudere questa pagina.</Text>
          </View>
        )}
        <Button
          title={
            isProcessing
              ? 'Invio in corso…'
              : `Conferma ordine (${totalAmount.toFixed(2)}€)`
          }
          onPress={handleSubmit}
          disabled={!canSubmit}
          accessibilityState={{ disabled: !canSubmit, busy: isProcessing }}
          variant="brand"
          size="cta"
          className="w-full"
        />
      </View>
    </View>
  );
}
