import { DeliveryAddressField } from '@/components/features/DeliveryAddressField';
import { Button } from '@/components/ui/Button';
import { PageTitle } from '@/components/ui/PageTitle';
import { TimeWheelModal } from '@/components/ui/TimeWheelModal';
import { supabase } from '@/lib/api/supabase';
import { BRAND } from '@/lib/data/brand';
import { useCreateOrder } from '@/lib/hooks/useCreateOrder';
import { useLoyaltySummary } from '@/lib/hooks/useLoyalty';
import { useOrderSubmissionGuard } from '@/lib/hooks/useOrderSubmissionGuard';
import { useCustomerLookup, type CustomerLookupOrder } from '@/lib/hooks/useCustomerLookup';
import { useOfflineQueue } from '@/lib/hooks/useOfflineQueue';
import { classifyItalianPhone } from '@/lib/utils/phone';
import { useAuth } from '@/lib/stores/AuthContext';
import { useAppSettings } from '@/lib/stores/AppSettingsContext';
import { getCartItemUnitPrice, useCart } from '@/lib/stores/CartContext';
import { useTenant } from '@/lib/stores/TenantContext';
import { finalizeDeliveryAddress, isAddressInDeliveryZone } from '@/lib/utils/deliveryZone';
import { isOpenAt, getNextOpening } from '@/lib/utils/businessHours';
import {
  assessPickup,
  customerHoursNotice,
  isHoursAvailabilityCopy,
  isOrderHoursError,
  listPickupSlots,
} from '@/lib/checkout/adminHours';
import { rememberAuthReturn } from '@/lib/auth/customerLogin';
import { buildCapacityUnitsToken, sumCartPizzaCapacity } from '@/lib/utils/pizzaCapacity';
import { loyaltyUserMessage } from '@/lib/loyalty/errors';
import { canRequestPoints, clampPointsRequest, displayedCheckoutTotal, maxRedeemablePoints } from '@/lib/loyalty/points';
import { PAY_AT_TILL_LABEL_EN, PAY_AT_TILL_LABEL_IT, PAY_AT_TILL_METHOD, PAY_AT_TILL_NOTE } from '@/lib/payments/payAtTill';
import { FontAwesome } from '@expo/vector-icons';
import { countries } from 'countries-list';
import { useRouter, Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { PointsRequestToggle } from '@/components/features/loyalty/PointsRequestToggle';
import { TurnstileWidget } from '@/components/features/TurnstileWidget';
import { isAntiabuseError } from '@/lib/utils/antiabuse';
import { isOrderLineError } from '@/lib/utils/orderLineErrors';
import { parseOrderItemNotes } from '@/lib/utils/orderItemDetails';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Image, Modal, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

type OrderType = 'eat_in' | 'take_away' | 'delivery';
type CheckoutStep = 'type' | 'time' | 'details' | 'payment';
type FulfillmentMode = 'asap' | 'scheduled';
type PhonePrefixOption = {
  id: string;
  dialCode: string;
  countryCode: string;
  countryName: string;
  flag: string;
  minDigits: number;
  maxDigits: number;
};

const NON_GEOGRAPHIC_PHONE_PREFIX_OPTIONS: PhonePrefixOption[] = [
  { id: 'XK-+383', dialCode: '+383', countryCode: 'XK', countryName: 'Kosovo', flag: '🇽🇰', minDigits: 8, maxDigits: 9 },
  { id: 'INT-+800', dialCode: '+800', countryCode: 'INT', countryName: 'International Freephone', flag: '🌐', minDigits: 6, maxDigits: 15 },
  { id: 'INT-+808', dialCode: '+808', countryCode: 'INT', countryName: 'Shared Cost Services', flag: '🌐', minDigits: 6, maxDigits: 15 },
  { id: 'INT-+870', dialCode: '+870', countryCode: 'INT', countryName: 'Inmarsat', flag: '🌐', minDigits: 6, maxDigits: 15 },
  { id: 'INT-+878', dialCode: '+878', countryCode: 'INT', countryName: 'Universal Personal Telecommunications', flag: '🌐', minDigits: 6, maxDigits: 15 },
  { id: 'INT-+881', dialCode: '+881', countryCode: 'INT', countryName: 'Global Mobile Satellite System', flag: '🌐', minDigits: 6, maxDigits: 15 },
  { id: 'INT-+882', dialCode: '+882', countryCode: 'INT', countryName: 'International Networks', flag: '🌐', minDigits: 6, maxDigits: 15 },
  { id: 'INT-+883', dialCode: '+883', countryCode: 'INT', countryName: 'International Networks 2', flag: '🌐', minDigits: 6, maxDigits: 15 },
];

function getFlagEmoji(countryCode: string): string {
  if (!/^[A-Z]{2}$/.test(countryCode)) return '🌐';

  return String.fromCodePoint(...countryCode.split('').map((char) => 127397 + char.charCodeAt(0)));
}

function buildPhonePrefixOptions(): PhonePrefixOption[] {
  const countryEntries = Object.entries(countries) as Array<
    [string, { name: string; phone: ReadonlyArray<number> }]
  >;

  const options = countryEntries.flatMap(([countryCode, details]) =>
    details.phone.map((phoneCode) => ({
      id: `${countryCode}-+${phoneCode}`,
      dialCode: `+${phoneCode}`,
      countryCode,
      countryName: details.name,
      flag: getFlagEmoji(countryCode),
      // IT: cellulari 9-10 cifre, fissi 6-11 (es. 0522 1717681)
      minDigits: countryCode === 'IT' ? 6 : 6,
      maxDigits: countryCode === 'IT' ? 11 : 15,
    }))
  );

  return [...options, ...NON_GEOGRAPHIC_PHONE_PREFIX_OPTIONS]
    .sort((a, b) => a.countryName.localeCompare(b.countryName));
}

const PHONE_PREFIX_OPTIONS: PhonePrefixOption[] = buildPhonePrefixOptions();
const DEFAULT_PHONE_OPTION: PhonePrefixOption =
  PHONE_PREFIX_OPTIONS.find((option) => option.countryCode === 'IT' && option.dialCode === '+39') ?? PHONE_PREFIX_OPTIONS[0];
const FULFILLMENT_NOTE_PREFIX = '[FULFILLMENT:';

function getFlagImageUri(countryCode: string): string | null {
  if (!/^[A-Z]{2}$/.test(countryCode)) return null;
  return `https://flagcdn.com/48x36/${countryCode.toLowerCase()}.png`;
}

function formatDeliveryAddress(street: string, civico: string): string {
  const trimmedStreet = street.trim();
  const trimmedCivico = civico.trim();
  if (!trimmedStreet) return trimmedCivico;
  if (!trimmedCivico) return trimmedStreet;
  return `${trimmedStreet}, ${trimmedCivico}`;
}

function splitAddressAndCivico(fullAddress: string): { street: string; civico: string } {
  const trimmed = fullAddress.trim();
  if (!trimmed) return { street: '', civico: '' };

  const match = trimmed.match(/^(.*?)(?:,\s*|\s+)(\d+\s*[A-Za-z]?)$/);
  if (match) {
    return { street: match[1].trim(), civico: match[2].trim() };
  }

  return { street: trimmed, civico: '' };
}

function parsePhoneInput(rawPhone: string): { dialCode: string; nationalNumber: string } {
  const normalized = rawPhone.trim().replaceAll(/\s+/g, '');
  const sortedPrefixes = [...PHONE_PREFIX_OPTIONS].sort((a, b) => b.dialCode.length - a.dialCode.length);
  const matched = sortedPrefixes.find((option) => normalized.startsWith(option.dialCode));

  if (!matched) {
    return {
      dialCode: '+39',
      nationalNumber: normalized.replaceAll(/\D/g, ''),
    };
  }

  return {
    dialCode: matched.dialCode,
    nationalNumber: normalized.slice(matched.dialCode.length).replaceAll(/\D/g, ''),
  };
}

function floorToWindowStart(target: Date, windowMinutes: number): Date {
  const normalizedWindow = Math.max(5, windowMinutes);
  const copy = new Date(target);
  copy.setSeconds(0, 0);
  const roundedMinutes = Math.floor(copy.getMinutes() / normalizedWindow) * normalizedWindow;
  copy.setMinutes(roundedMinutes);
  return copy;
}

function buildSchedulingToken(fulfillmentAtIso: string): string {
  return `${FULFILLMENT_NOTE_PREFIX}${fulfillmentAtIso}]`;
}

function formatLocalHourMinute(date: Date): string {
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
}

function formatSlotKey(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

type CapacitySnapshotRow = {
  created_at: string;
  fulfillment_token: string | null;
  order_type: string;
  capacity_units?: number | null;
};

function getOrderSlotStart(
  order: CapacitySnapshotRow,
  windowMinutes: number
): number | null {
  const baseDate = order.fulfillment_token
    ? new Date(order.fulfillment_token)
    : new Date(order.created_at);
  if (Number.isNaN(baseDate.getTime())) return null;
  return floorToWindowStart(baseDate, windowMinutes).getTime();
}

function sumSlotPizzaUnits(
  orders: CapacitySnapshotRow[],
  checkoutOrderType: OrderType,
  slotStart: number,
  windowMinutes: number
): number {
  return orders.reduce((sum, order) => {
    const isDeliveryOrder = order.order_type === 'delivery';
    const shouldCountOrder = checkoutOrderType === 'delivery' ? isDeliveryOrder : !isDeliveryOrder;
    if (!shouldCountOrder) return sum;

    const orderSlotStart = getOrderSlotStart(order, windowMinutes);
    if (orderSlotStart !== slotStart) return sum;

    const units = Number(order.capacity_units);
    return sum + (Number.isFinite(units) && units >= 0 ? units : 1);
  }, 0);
}

export default function CheckoutScreen() {
  const { items, totalAmount, clearCart, addItem, removeProductLines } = useCart();
  const { profile, isAuthenticated, isLoading: isAuthLoading } = useAuth();
  const {
    language,
    deliveryFee,
    acceptingOrders,
    ordersPausedUntil,
    maxOrdersPerWindow,
    orderWindowMinutes,
    deliveryMaxOrdersPerWindow,
    deliveryOrderWindowMinutes,
    disabledTimeSlots,
    businessHours,
    shiftDoughBallsTotal,
    shiftStartedAt,
    refreshOrderSettings,
  } = useAppSettings();
  const { companyId } = useTenant();
  const { addToQueue, isOnline } = useOfflineQueue();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const createOrder = useCreateOrder();
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);

  // Restart validation after a reload: customer and scheduling fields are not persisted.
  const [step, setStep] = useState<CheckoutStep>('type');
  const [orderType, setOrderType] = useState<OrderType>('eat_in');
  const { isProcessing, start, complete } = useOrderSubmissionGuard();
  const [submissionError, setSubmissionError] = useState<string | null>(null);
  const [hoursNotice, setHoursNotice] = useState<string | null>(null);
  const refreshSettingsRef = useRef(refreshOrderSettings);
  refreshSettingsRef.current = refreshOrderSettings;
  const confirmLockRef = useRef(false);
  const [pointsRequested, setPointsRequested] = useState(0);
  const loyalty = useLoyaltySummary(isAuthenticated && profile?.role === 'customer');
  const [showPhonePrefixModal, setShowPhonePrefixModal] = useState(false);
  const [phonePrefixSearch, setPhonePrefixSearch] = useState('');
  const [fulfillmentMode, setFulfillmentMode] = useState<FulfillmentMode>('asap');
  const [asapFulfillmentTimeIso, setAsapFulfillmentTimeIso] = useState<string | null>(null);
  const [selectedFulfillmentTimeIso, setSelectedFulfillmentTimeIso] = useState<string | null>(null);
  const [isCheckingAvailability, setIsCheckingAvailability] = useState(false);
  const [availabilityError, setAvailabilityError] = useState<string | null>(null);
  const [showFulfillmentPicker, setShowFulfillmentPicker] = useState(false);
  const availabilityCheckStartedAtRef = useRef<number | null>(null);

  const i18n = useMemo(
    () =>
      language === 'en'
        ? {
            reviewTitle: 'How would you like to order?',
            reviewSubtitle: 'Choose the option that is most convenient for you.',
            dineInTitle: 'Dine in',
            dineInSubtitle: 'Table service',
            takeawayTitle: 'Take away',
            takeawaySubtitle: 'Pickup in store',
            deliveryTitle: 'Delivery',
            deliverySubtitle: `Home delivery (+€${deliveryFee.toFixed(2)})`,
            detailsTitle: 'Your details',
            timeTitle: 'Choose a time',
            timeSubtitle: 'Tell us when you would like your order to be ready.',
            selectedService: 'Selected service',
            scheduledTimesTitle: 'Or choose a specific time',
            asapTimeHint: 'We will prepare your order at the earliest available time.',
            paymentTitle: 'Payment',
            nameLabelOptional: 'Name (optional)',
            nameLabelRequired: 'Name *',
            tableLabel: 'Table number *',
            phoneLabel: 'Phone *',
            phonePrefixLabel: 'Prefix',
            phoneRequired: 'Please enter a phone number',
            addressLabel: 'Address *',
            civicoLabel: 'House number *',
            fulfillmentTitle: 'When do you want your order?',
            asapLabel: 'As soon as possible',
            scheduleLabel: 'Choose time',
            selectTimePlaceholder: 'Select time slot',
            pickTimeWithWheel: 'Choose another time',
            preferredTimeLabel: 'Preferred time (optional)',
            preferredTimeSelected: 'Preferred time selected',
            unavailableRestaurantClosed: 'This restaurant is not taking orders right now. Please try later.',
            unavailableOutsideWorkingHours: 'The restaurant is currently closed based on working hours.',
            unavailablePausedUntil: 'Orders are paused until',
            unavailableSlotDisabled: 'This time slot is disabled by the restaurant.',
            unavailableCapacity: 'Pizza capacity for this time slot is full. Please choose another time.',
            unavailableDeliveryCapacity: 'Delivery pizza capacity for this time slot is full. Please choose another time.',
            unavailableShiftDough: 'Not enough dough balls left for tonight. Please reduce your order or try later.',
            unavailableShiftTracking: 'Dough capacity tracking is temporarily unavailable. Please try later.',
            checkingAvailability: 'Checking time availability...',
            queueAtNextOpeningPrompt: 'Do you want to queue this order for the next opening time at',
            queueAtNextOpeningAction: 'Queue order',
            namePlaceholder: 'Your name',
            tablePlaceholder: 'e.g. 5',
            phonePlaceholder: 'e.g. 3331234567',
            addressPlaceholder: 'Street in Montecchio Emilia or Villa Aiola',
            civicoPlaceholder: 'e.g. 12',
            addressMapHint: 'Tap the map or drag the pin to set your delivery location.',
            addressSearching: 'Searching addresses...',
            deliveryZoneHint: 'Delivery is only possible in Montecchio Emilia and Villa Aiola.',
            deliveryZoneError: 'Delivery is only possible in Montecchio Emilia and Villa Aiola.',
            summaryTitle: 'Order summary',
            table: 'Table',
            pickup: 'Take away',
            delivery: 'Delivery',
            subtotal: 'Subtotal',
            deliveryFee: 'Delivery fee',
            total: 'Total',
            paymentMethod: 'Payment method',
            comingSoon: 'Coming soon',
            terminal: 'POS at counter',
            terminalSubtitle: 'Physical terminal',
            cash: 'Cash',
            cashSubtitle: 'Pay at counter',
            cashDeliverySubtitle: 'Pay on delivery',
            confirmOrder: 'Confirm order',
            saveOrder: 'Save order',
            back: 'Back',
            continue: 'Continue',
            orderConfirmed: 'Order confirmed',
            openSummary: 'Open order summary',
            orderSaved: 'Order saved',
            orderSavedSubtitle: 'Your order will sync when connection is back.',
            orderSendingTitle: 'Sending order',
            orderSendingMessage: 'Il tuo ordine è in attesa di conferma. Non chiudere la pagina.',
            missingFields: 'Missing fields',
            missingFieldsSubtitle: 'Please complete all required fields highlighted in red.',
            invalidPhone: 'Please enter a valid phone number',
            cannotCreateOrder: 'Unable to create order now. Please try again.',
            offline: 'Offline',
            offlineOrderSaved: 'Order saved locally',
            customerRecognized: 'Customer recognized',
            customerRegistered: 'registered',
            useCustomerData: 'Use customer data',
            recentOrders: 'Recent orders',
            reorder: 'Reorder',
            reorderDone: 'Items added to cart. You can edit them before confirming.',
            reorderEmpty: 'Products from this order are no longer available.',
          }
        : {
            reviewTitle: 'Come vuoi ordinare?',
            reviewSubtitle: 'Scegli la modalità più comoda per te.',
            dineInTitle: 'Mangio qui',
            dineInSubtitle: 'Servizio al tavolo',
            takeawayTitle: 'Da asporto',
            takeawaySubtitle: 'Ritiro in negozio',
            deliveryTitle: 'Delivery',
            deliverySubtitle: `A domicilio (+€${deliveryFee.toFixed(2)})`,
            detailsTitle: 'I tuoi dati',
            timeTitle: 'Scegli l’orario',
            timeSubtitle: 'Dicci quando vuoi che il tuo ordine sia pronto.',
            selectedService: 'Servizio scelto',
            scheduledTimesTitle: 'Oppure scegli un orario preciso',
            asapTimeHint: 'Prepareremo il tuo ordine al primo orario disponibile.',
            paymentTitle: 'Pagamento',
            nameLabelOptional: 'Nome (opzionale)',
            nameLabelRequired: 'Nome *',
            tableLabel: 'Numero tavolo *',
            phoneLabel: 'Telefono *',
            phonePrefixLabel: 'Prefisso',
            phoneRequired: 'Inserisci un numero di telefono',
            addressLabel: 'Indirizzo *',
            civicoLabel: 'Numero civico *',
            fulfillmentTitle: 'Quando vuoi ricevere l ordine?',
            asapLabel: 'Il prima possibile',
            scheduleLabel: 'Scegli orario',
            selectTimePlaceholder: 'Seleziona fascia oraria',
            pickTimeWithWheel: 'Scegli un altro orario',
            preferredTimeLabel: 'Orario preferito (opzionale)',
            preferredTimeSelected: 'Orario preferito selezionato',
            unavailableRestaurantClosed: 'Questo ristorante non sta accettando ordini al momento. Riprova più tardi.',
            unavailableOutsideWorkingHours: 'Il ristorante è chiuso in base agli orari di apertura.',
            unavailablePausedUntil: 'Ordini in pausa fino alle',
            unavailableSlotDisabled: 'Questa fascia oraria è disattivata dal ristorante.',
            unavailableCapacity: 'Capacità pizze esaurita per questa fascia. Scegli un altro orario.',
            unavailableDeliveryCapacity: 'Capacità pizze delivery esaurita per questa fascia. Scegli un altro orario.',
            unavailableShiftDough: 'Palline esaurite per questa serata. Riduci l ordine o riprova più tardi.',
            unavailableShiftTracking: 'Tracking palline temporaneamente non disponibile. Riprova più tardi.',
            checkingAvailability: 'Controllo disponibilità orario...',
            queueAtNextOpeningPrompt: 'Vuoi mettere questo ordine in coda per la prossima apertura alle',
            queueAtNextOpeningAction: 'Metti in coda',
            namePlaceholder: 'Il tuo nome',
            tablePlaceholder: 'Es: 5',
            phonePlaceholder: 'Es: 3331234567',
            addressPlaceholder: 'Via a Montecchio Emilia o Villa Aiola',
            civicoPlaceholder: 'Es: 12',
            addressMapHint: 'Tocca la mappa o trascina il segnaposto per impostare il punto di consegna.',
            addressSearching: 'Ricerca indirizzi...',
            deliveryZoneHint: 'Le consegne sono possibili solo a Montecchio Emilia e Villa Aiola.',
            deliveryZoneError: 'Le consegne sono possibili solo a Montecchio Emilia e Villa Aiola.',
            summaryTitle: 'Riepilogo ordine',
            table: 'Tavolo',
            pickup: 'Asporto',
            delivery: 'Consegna',
            subtotal: 'Subtotale',
            deliveryFee: 'Costo consegna',
            total: 'Totale',
            paymentMethod: 'Metodo di pagamento',
            comingSoon: 'In arrivo',
            terminal: 'POS in cassa',
            terminalSubtitle: 'Terminale fisico',
            cash: 'Contanti',
            cashSubtitle: 'Paga in cassa',
            cashDeliverySubtitle: 'Paga alla consegna',
            confirmOrder: 'Conferma ordine',
            saveOrder: 'Salva ordine',
            back: 'Indietro',
            continue: 'Continua',
            orderConfirmed: 'Ordine confermato',
            openSummary: 'Vai al riepilogo ordine',
            orderSaved: 'Ordine salvato',
            orderSavedSubtitle: 'Il tuo ordine verra inviato quando la connessione sara ripristinata.',
            orderSendingTitle: 'Invio ordine in corso',
            orderSendingMessage: 'Il tuo ordine è in attesa di conferma. Non chiudere la pagina.',
            missingFields: 'Campi mancanti',
            missingFieldsSubtitle: 'Compila tutti i campi obbligatori evidenziati in rosso.',
            invalidPhone: 'Inserisci un numero di telefono valido',
            cannotCreateOrder: "Impossibile creare l'ordine. Riprova tra poco.",
            offline: 'Offline',
            offlineOrderSaved: 'Ordine salvato in locale',
            customerRecognized: 'Cliente riconosciuto',
            customerRegistered: 'registrato',
            useCustomerData: 'Usa dati cliente',
            recentOrders: 'Ordini recenti',
            reorder: 'Riordina',
            reorderDone: 'Prodotti aggiunti al carrello. Puoi modificarli prima di confermare.',
            reorderEmpty: 'I prodotti di questo ordine non sono più disponibili.',
          },
    [language, deliveryFee]
  );

  const appliedDeliveryFee = orderType === 'delivery' ? deliveryFee : 0;
  const checkoutTotal = displayedCheckoutTotal(totalAmount, appliedDeliveryFee, pointsRequested);
  const showPoints = canRequestPoints({
    authenticated: isAuthenticated,
    role: profile?.role,
    enabled: loyalty.data?.enabled === true,
  });
  const pointsMax = loyalty.data
    ? maxRedeemablePoints(loyalty.data.balance, loyalty.data.pointsPerRedeemUnit, totalAmount, loyalty.data.redeemValueEur)
    : 0;
  const isDelivery = orderType === 'delivery';


  // Customer Details
  const [name, setName] = useState('');
  const [selectedPhoneOptionId, setSelectedPhoneOptionId] = useState(DEFAULT_PHONE_OPTION.id);
  const [phoneNumber, setPhoneNumber] = useState('');
  const [address, setAddress] = useState('');
  const [civico, setCivico] = useState('');
  const [tableNumber, setTableNumber] = useState('');
  const [errors, setErrors] = useState<{name?: string; phone?: string; address?: string; civico?: string; tableNumber?: string}>({});
  const selectedPhonePrefix = PHONE_PREFIX_OPTIONS.find((option) => option.id === selectedPhoneOptionId) ?? DEFAULT_PHONE_OPTION;
  const fullPhoneNumber = `${selectedPhonePrefix.dialCode}${phoneNumber}`;
  const fullDeliveryAddress = finalizeDeliveryAddress(formatDeliveryAddress(address, civico));

  // Ordini telefonici: riconoscimento cliente dal numero (fisso o cellulare).
  // Solo per admin/cassa, per non esporre dati di altri clienti.
  const isAdminUser = profile?.role === 'admin';
  const phoneClassification = classifyItalianPhone(phoneNumber);
  const isLookupEnabled =
    isAdminUser &&
    (orderType === 'take_away' || orderType === 'delivery') &&
    phoneNumber.length >= 6;
  const customerLookup = useCustomerLookup(fullPhoneNumber, isLookupEnabled);
  const recognizedCustomer = customerLookup.data?.customer ?? null;
  const recognizedOrders = customerLookup.data?.orders ?? [];

  const applyCustomerData = () => {
    if (!recognizedCustomer) return;
    if (recognizedCustomer.name) setName(recognizedCustomer.name);
    if (recognizedCustomer.address) {
      const parsedAddress = splitAddressAndCivico(recognizedCustomer.address);
      setAddress(parsedAddress.street);
      setCivico(parsedAddress.civico);
    }
  };

  const handleReorder = (pastOrder: CustomerLookupOrder) => {
    let addedCount = 0;
    pastOrder.items.forEach((item) => {
      if (item.product) {
        // Same options as the past order (the server re-prices them), the old
        // customer note stays a note. Never the raw notes as free text.
        const parsed = parseOrderItemNotes(item.notes);
        addItem(item.product, item.quantity, parsed.freeNote ?? '', parsed.modifiers);
        addedCount += item.quantity;
      }
    });
    Alert.alert(i18n.reorder, addedCount > 0 ? i18n.reorderDone : i18n.reorderEmpty, [{ text: 'OK' }]);
  };
  const filteredPhonePrefixOptions = useMemo(() => {
    const query = phonePrefixSearch.trim().toLowerCase();
    if (!query) return PHONE_PREFIX_OPTIONS;

    return PHONE_PREFIX_OPTIONS.filter(
      (option) =>
        option.countryName.toLowerCase().includes(query) ||
        option.countryCode.toLowerCase().includes(query) ||
        option.dialCode.includes(query)
    );
  }, [phonePrefixSearch]);
  const pausedUntilDate =
    ordersPausedUntil && !Number.isNaN(new Date(ordersPausedUntil).getTime())
      ? new Date(ordersPausedUntil)
      : null;
  const pausedUntilTimestamp = pausedUntilDate?.getTime() ?? null;
  const isRestaurantTemporarilyClosed =
    !acceptingOrders || (pausedUntilDate ? pausedUntilDate.getTime() > Date.now() : false);
  const isClosedByBusinessHours = !isOpenAt(new Date(), businessHours);
  const nextBusinessOpening = isClosedByBusinessHours ? getNextOpening(new Date(), businessHours) : null;
  const nextBusinessOpeningTimestamp = nextBusinessOpening?.getTime() ?? null;
  const activeOrderWindowMinutes = orderType === 'delivery' ? deliveryOrderWindowMinutes : orderWindowMinutes;
  const activeMaxPizzaUnitsPerWindow = orderType === 'delivery' ? deliveryMaxOrdersPerWindow : maxOrdersPerWindow;
  const cartPizzaUnits = useMemo(() => sumCartPizzaCapacity(items), [items]);
  const isShiftDoughTrackingEnabled =
    shiftDoughBallsTotal !== null && shiftDoughBallsTotal > 0 && !!shiftStartedAt;
  const schedulingBaseIso = useMemo(
    () =>
      floorToWindowStart(
        new Date(Date.now() + activeOrderWindowMinutes * 60_000),
        activeOrderWindowMinutes
      ).toISOString(),
    [activeOrderWindowMinutes]
  );
  const availableTimeSlots = useMemo(
    () => listPickupSlots(new Date(schedulingBaseIso), activeOrderWindowMinutes, businessHours),
    [activeOrderWindowMinutes, businessHours, schedulingBaseIso]
  );

  useEffect(() => {
    if (step !== 'time') return;
    void refreshSettingsRef.current().catch(() => undefined);
  }, [step]);

  useEffect(() => {
    if (availableTimeSlots.length === 0) return;
    setAsapFulfillmentTimeIso((prev) => {
      if (!prev) return availableTimeSlots[0].iso;
      const stillAvailable = availableTimeSlots.some((slot) => slot.iso === prev);
      return stillAvailable ? prev : availableTimeSlots[0].iso;
    });
  }, [availableTimeSlots]);

  const selectedFulfillmentIso = useMemo(() => {
    if (fulfillmentMode === 'scheduled' && selectedFulfillmentTimeIso) {
      return selectedFulfillmentTimeIso;
    }
    if (asapFulfillmentTimeIso) {
      return asapFulfillmentTimeIso;
    }
    const fallbackSlot = availableTimeSlots[0]?.iso;
    if (fallbackSlot) return fallbackSlot;
    const asapTarget = new Date(Date.now() + activeOrderWindowMinutes * 60_000);
    return floorToWindowStart(asapTarget, activeOrderWindowMinutes).toISOString();
  }, [fulfillmentMode, selectedFulfillmentTimeIso, asapFulfillmentTimeIso, availableTimeSlots, activeOrderWindowMinutes]);

  useEffect(() => {
    if (fulfillmentMode === 'scheduled' && !selectedFulfillmentTimeIso && availableTimeSlots.length > 0) {
      setSelectedFulfillmentTimeIso(availableTimeSlots[0].iso);
    }
  }, [fulfillmentMode, selectedFulfillmentTimeIso, availableTimeSlots]);

  useEffect(() => {
    let isCancelled = false;

    const verifyAvailability = async () => {
      if (!companyId || !selectedFulfillmentIso) {
        if (!isCancelled) {
          setIsCheckingAvailability(false);
        }
        return;
      }

      const selectedDate = new Date(selectedFulfillmentIso);
      const selectedKey = formatSlotKey(selectedDate);
      const selectedSlotStart = floorToWindowStart(selectedDate, activeOrderWindowMinutes).getTime();

      if (disabledTimeSlots.includes(selectedKey)) {
        if (fulfillmentMode === 'asap') {
          const fallbackSlot = availableTimeSlots.find((slot) => !disabledTimeSlots.includes(slot.key));
          if (fallbackSlot && fallbackSlot.iso !== selectedFulfillmentIso) {
            setAsapFulfillmentTimeIso(fallbackSlot.iso);
            if (!isCancelled) {
              setIsCheckingAvailability(false);
              setAvailabilityError(null);
            }
            return;
          }
        }
        if (!isCancelled) {
          setIsCheckingAvailability(false);
          setAvailabilityError(i18n.unavailableSlotDisabled);
        }
        return;
      }
      if (!isOpenAt(selectedDate, businessHours)) {
        const opening = nextBusinessOpening
          ? ` ${i18n.queueAtNextOpeningPrompt} ${formatLocalHourMinute(nextBusinessOpening)}.`
          : '';
        if (!isCancelled) {
          setIsCheckingAvailability(false);
          setAvailabilityError(i18n.unavailableOutsideWorkingHours + opening);
        }
        return;
      }
      if (isRestaurantTemporarilyClosed) {
        if (!isCancelled) {
          setIsCheckingAvailability(false);
          if (pausedUntilDate) {
            setAvailabilityError(`${i18n.unavailablePausedUntil} ${formatLocalHourMinute(pausedUntilDate)}.`);
          } else {
            setAvailabilityError(i18n.unavailableRestaurantClosed);
          }
        }
        return;
      }
      if (!isOnline) {
        if (!isCancelled) {
          setIsCheckingAvailability(false);
          setAvailabilityError(null);
        }
        return;
      }

      if (!isCancelled) {
        setIsCheckingAvailability(true);
        availabilityCheckStartedAtRef.current = Date.now();
        setAvailabilityError(null);
      }

      let watchdog: ReturnType<typeof setTimeout> | null = null;
      try {
        watchdog = setTimeout(() => {
          if (!isCancelled) {
            setIsCheckingAvailability(false);
            availabilityCheckStartedAtRef.current = null;
          }
        }, 6000);

        const rangeStart = new Date(selectedDate.getTime() - 24 * 60 * 60 * 1000).toISOString();
        const rangeEnd = new Date(selectedDate.getTime() + 24 * 60 * 60 * 1000).toISOString();

        const capacityRequest = supabase.rpc('get_capacity_snapshot', {
          p_company: companyId,
          p_from: rangeStart,
          p_to: rangeEnd,
        });
        const shiftRequest = isShiftDoughTrackingEnabled
          ? supabase.rpc('get_shift_dough_usage', {
              p_company: companyId,
              p_since: shiftStartedAt!,
            })
          : Promise.resolve({ data: 0, error: null });

        const [{ data, error }, shiftUsageResponse] = await Promise.all([
          capacityRequest,
          shiftRequest,
        ]);

        if (isCancelled) return;

        if (error) {
          setAvailabilityError(null);
          return;
        }

        const snapshot = (data ?? []) as CapacitySnapshotRow[];
        const usedPizzaUnits = sumSlotPizzaUnits(
          snapshot,
          orderType,
          selectedSlotStart,
          activeOrderWindowMinutes
        );
        const projectedPizzaUnits = usedPizzaUnits + cartPizzaUnits;

        if (projectedPizzaUnits > activeMaxPizzaUnitsPerWindow) {
          if (fulfillmentMode === 'asap') {
            const fallbackSlot = availableTimeSlots.find((slot) => {
              if (disabledTimeSlots.includes(slot.key)) return false;
              const slotStart = floorToWindowStart(new Date(slot.iso), activeOrderWindowMinutes).getTime();
              const slotUsedUnits = sumSlotPizzaUnits(
                snapshot,
                orderType,
                slotStart,
                activeOrderWindowMinutes
              );
              return slotUsedUnits + cartPizzaUnits <= activeMaxPizzaUnitsPerWindow;
            });

            if (fallbackSlot && fallbackSlot.iso !== selectedFulfillmentIso) {
              setAsapFulfillmentTimeIso(fallbackSlot.iso);
              setAvailabilityError(null);
              return;
            }
          }

          setAvailabilityError(orderType === 'delivery' ? i18n.unavailableDeliveryCapacity : i18n.unavailableCapacity);
          return;
        }

        if (isShiftDoughTrackingEnabled) {
          if (shiftUsageResponse.error) {
            setAvailabilityError(i18n.unavailableShiftTracking);
            return;
          }

          const shiftUsedUnits = Number(shiftUsageResponse.data);
          const normalizedShiftUsed =
            Number.isFinite(shiftUsedUnits) && shiftUsedUnits >= 0 ? shiftUsedUnits : 0;

          if (normalizedShiftUsed + cartPizzaUnits > shiftDoughBallsTotal!) {
            setAvailabilityError(i18n.unavailableShiftDough);
            return;
          }
        }

        setAvailabilityError(null);
      } catch {
        if (!isCancelled) {
          setAvailabilityError(null);
        }
      } finally {
        if (watchdog) {
          clearTimeout(watchdog);
        }
        if (!isCancelled) {
          setIsCheckingAvailability(false);
          availabilityCheckStartedAtRef.current = null;
        }
      }
    };

    void verifyAvailability();
    return () => {
      isCancelled = true;
    };
  }, [
    companyId,
    selectedFulfillmentIso,
    activeOrderWindowMinutes,
    activeMaxPizzaUnitsPerWindow,
    cartPizzaUnits,
    items,
    orderType,
    fulfillmentMode,
    availableTimeSlots,
    disabledTimeSlots,
    businessHours,
    isClosedByBusinessHours,
    nextBusinessOpeningTimestamp,
    isRestaurantTemporarilyClosed,
    pausedUntilTimestamp,
    isOnline,
    isShiftDoughTrackingEnabled,
    shiftDoughBallsTotal,
    shiftStartedAt,
    i18n.queueAtNextOpeningPrompt,
    i18n.unavailableOutsideWorkingHours,
    i18n.unavailableCapacity,
    i18n.unavailableDeliveryCapacity,
    i18n.unavailableShiftDough,
    i18n.unavailableShiftTracking,
    i18n.unavailablePausedUntil,
    i18n.unavailableRestaurantClosed,
    i18n.unavailableSlotDisabled,
  ]);

  // Pre-fill data if logged in
  useEffect(() => {
    if (isAuthenticated && profile) {
      setName(profile.full_name || '');
      const parsed = parsePhoneInput(profile.phone || '');
      const matchedOption = PHONE_PREFIX_OPTIONS.find((option) => option.dialCode === parsed.dialCode);
      setSelectedPhoneOptionId(matchedOption?.id ?? DEFAULT_PHONE_OPTION.id);
      setPhoneNumber(parsed.nationalNumber);
      const parsedAddress = splitAddressAndCivico(profile.address || '');
      setAddress(parsedAddress.street);
      setCivico(parsedAddress.civico);
    }
  }, [isAuthenticated, profile]);

  // Ordinare richiede un utente loggato: senza sessione si va al login.
  // Il carrello resta; al ritorno da Google o dal magic link si riapre questo checkout.
  useEffect(() => {
    if (!isAuthLoading && !isAuthenticated) {
      rememberAuthReturn('/modal');
      router.replace('/login');
    }
  }, [isAuthLoading, isAuthenticated, router]);

  const handleNextStep = () => {
    if (step === 'type') {
      setStep('time');
    } else if (step === 'time') {
      const isLongAvailabilityCheck =
        isCheckingAvailability &&
        availabilityCheckStartedAtRef.current !== null &&
        Date.now() - availabilityCheckStartedAtRef.current > 6000;
      if (isCheckingAvailability && !isLongAvailabilityCheck) {
        Alert.alert(i18n.timeTitle, i18n.checkingAvailability, [{ text: 'OK' }]);
        return;
      }

      if (
        availabilityError &&
        isClosedByBusinessHours &&
        nextBusinessOpening &&
        new Date(selectedFulfillmentIso).getTime() < nextBusinessOpening.getTime()
      ) {
        Alert.alert(
          i18n.unavailableRestaurantClosed,
          `${i18n.queueAtNextOpeningPrompt} ${formatLocalHourMinute(nextBusinessOpening)}?`,
          [
            { text: i18n.back, style: 'cancel' },
            {
              text: i18n.queueAtNextOpeningAction,
              onPress: () => {
                setFulfillmentMode('scheduled');
                setSelectedFulfillmentTimeIso(nextBusinessOpening.toISOString());
              },
            },
          ]
        );
        return;
      }

      if (availabilityError) {
        Alert.alert(i18n.timeTitle, availabilityError, [{ text: 'OK' }]);
        return;
      }

      setStep('details');
    } else if (step === 'details') {
      // Clear previous errors
      setErrors({});
      
      const newErrors: {name?: string; phone?: string; address?: string; civico?: string; tableNumber?: string} = {};
      let hasError = false;

      // Validate Name
      if (orderType !== 'eat_in' && !name.trim()) {
        newErrors.name = 'Inserisci il tuo nome';
        hasError = true;
      }

      // Validate Table Number
      if (orderType === 'eat_in' && !tableNumber.trim()) {
        newErrors.tableNumber = 'Inserisci il numero del tavolo';
        hasError = true;
      }

      // Validate Phone
      if (orderType === 'take_away' || orderType === 'delivery') {
        const numericPhone = phoneNumber.replaceAll(/\D/g, '');
        const isItalianFormatValid =
          selectedPhonePrefix.dialCode !== '+39' || numericPhone.length === 0 || /^[03]/.test(numericPhone);
        const isLengthValid =
          numericPhone.length >= selectedPhonePrefix.minDigits &&
          numericPhone.length <= selectedPhonePrefix.maxDigits;

        if (!numericPhone) {
          newErrors.phone = i18n.phoneRequired;
          hasError = true;
        } else if (!isLengthValid || !isItalianFormatValid) {
          newErrors.phone = i18n.invalidPhone;
          hasError = true;
        }
      }

      // Validate Address
      if (orderType === 'delivery' && !address.trim()) {
        newErrors.address = 'Inserisci l\'indirizzo di consegna';
        hasError = true;
      } else if (orderType === 'delivery' && !isAddressInDeliveryZone(fullDeliveryAddress)) {
        newErrors.address = i18n.deliveryZoneError;
        hasError = true;
      }

      if (orderType === 'delivery' && !civico.trim()) {
        newErrors.civico = 'Inserisci il numero civico';
        hasError = true;
      }

      if (hasError) {
        setErrors(newErrors);
        const isZoneError = newErrors.address === i18n.deliveryZoneError;
        Alert.alert(
          isZoneError ? i18n.deliveryTitle : i18n.missingFields,
          isZoneError ? i18n.deliveryZoneError : i18n.missingFieldsSubtitle,
          [{ text: 'OK' }]
        );
        return;
      }

      setStep('payment');
    }
  };

  const handleBackStep = () => {
    if (step === 'payment') setStep('details');
    else if (step === 'details') setStep('time');
    else if (step === 'time') setStep('type');
    else router.replace('/(tabs)/menu');
  };

  const showHoursRejection = (reason: string) => {
    const message = customerHoursNotice(reason, language === 'en' ? 'en' : 'it');
    setAvailabilityError(message);
    setHoursNotice(message);
    setSubmissionError(message);
    setStep('time');
  };

  const handlePayment = async () => {
    if (items.length === 0 || confirmLockRef.current) return;
    if (orderType === 'delivery' && !isAddressInDeliveryZone(fullDeliveryAddress)) {
      Alert.alert(i18n.deliveryTitle, i18n.deliveryZoneError, [{ text: 'OK' }]);
      setSubmissionError(i18n.deliveryZoneError);
      return;
    }

    confirmLockRef.current = true;
    try {
      const checkoutLanguage = language === 'en' ? 'en' : 'it';
      let liveAccepting = acceptingOrders;
      let livePausedUntil = ordersPausedUntil;
      let liveHours = businessHours;
      let liveDisabled = disabledTimeSlots;
      try {
        const live = await refreshOrderSettings();
        liveAccepting = live.acceptingOrders;
        livePausedUntil = live.ordersPausedUntil;
        liveHours = live.businessHours;
        liveDisabled = live.disabledTimeSlots;
      } catch {
        if (isOnline) {
          const message = checkoutLanguage === 'en'
            ? 'Could not refresh the shop hours. Your cart is still here. Please try again.'
            : 'Impossibile aggiornare gli orari del negozio. Il carrello è ancora qui. Riprova.';
          setAvailabilityError(message);
          setHoursNotice(message);
          setSubmissionError(message);
          setStep('time');
          return;
        }
      }

      const decision = assessPickup({
        now: new Date(),
        requested: new Date(selectedFulfillmentIso),
        acceptingOrders: liveAccepting,
        ordersPausedUntil: livePausedUntil,
        businessHours: liveHours,
        disabledTimeSlots: liveDisabled,
        language: checkoutLanguage,
      });
      if (!decision.ok) {
        showHoursRejection(decision.message);
        return;
      }

      if (availabilityError && !isHoursAvailabilityCopy(availabilityError)) {
        Alert.alert(i18n.missingFields, availabilityError, [{ text: 'OK' }]);
        setSubmissionError(availabilityError);
        return;
      }
      const isLongAvailabilityCheck =
        isCheckingAvailability &&
        availabilityCheckStartedAtRef.current !== null &&
        Date.now() - availabilityCheckStartedAtRef.current > 6000;
      if (isCheckingAvailability && !isLongAvailabilityCheck) {
        Alert.alert(i18n.missingFields, i18n.checkingAvailability, [{ text: 'OK' }]);
        return;
      }

      if (!start()) return;
      setSubmissionError(null);
      setHoursNotice(null);
    const fulfillmentToken = buildSchedulingToken(selectedFulfillmentIso);
    const capacityToken = buildCapacityUnitsToken(cartPizzaUnits);
    const fulfillmentLabel =
      fulfillmentMode === 'asap'
        ? `ASAP (${formatLocalHourMinute(new Date(selectedFulfillmentIso))})`
        : formatLocalHourMinute(new Date(selectedFulfillmentIso));
    const baseNotes = `${PAY_AT_TILL_NOTE}${appliedDeliveryFee > 0 ? ` | Delivery fee: €${appliedDeliveryFee.toFixed(2)}` : ''}`;
    const notesWithFulfillment = `${baseNotes} | Fulfillment: ${fulfillmentLabel} | ${fulfillmentToken} | ${capacityToken}`;

    try {
      // If offline, queue the order instead of trying to create it
      if (!isOnline) {
        await addToQueue({
          items,
          notes: notesWithFulfillment,
          orderType,
          customerName: name,
          customerPhone: fullPhoneNumber,
          deliveryAddress: fullDeliveryAddress,
          tableNumber: tableNumber,
          paymentMethod: PAY_AT_TILL_METHOD,
          pointsRequested: showPoints && loyalty.data
            ? clampPointsRequest(pointsRequested, pointsMax, loyalty.data.pointsPerRedeemUnit)
            : 0,
        });

        // Queuing stays on this screen until the offline notice is dismissed.
        await complete(false);
        clearCart();
        Alert.alert(
          i18n.orderSaved,
          i18n.orderSavedSubtitle,
          [{ text: 'OK', onPress: () => router.replace('/(tabs)/menu') }]
        );
        return;
      }

      const result = await createOrder.mutateAsync({
        items,
        notes: notesWithFulfillment,
        orderType,
        customerName: name,
        customerPhone: fullPhoneNumber,
        deliveryAddress: fullDeliveryAddress,
        tableNumber: tableNumber,
        fulfillmentMode,
        fulfillmentAt: selectedFulfillmentIso,
        paymentMethod: PAY_AT_TILL_METHOD,
        turnstileToken,
        pointsRequested: showPoints && loyalty.data
          ? clampPointsRequest(pointsRequested, pointsMax, loyalty.data.pointsPerRedeemUnit)
          : 0,
      });

      console.log('✅ Order created successfully:', result.orderId);

      await complete(true);
      clearCart();
      router.replace(
        `/order-tracking?orderType=${encodeURIComponent(orderType)}&orderId=${encodeURIComponent(result.orderId)}`
      );
    } catch (error) {
      if (isOrderHoursError(error) && error.keepCart) {
        showHoursRejection(error.message);
        setTurnstileToken(null);
        setTurnstileResetKey((k) => k + 1);
        try { await refreshOrderSettings(); } catch { /* il motivo del server resta visibile */ }
        await complete(false);
        return;
      }
      await complete(false);
      // Il token Turnstile è monouso: dopo un invio fallito ne serve uno nuovo.
      setTurnstileToken(null);
      setTurnstileResetKey((k) => k + 1);
      console.error('❌ Order creation failed:', error);
      // Prodotto non più disponibile / opzioni non valide: tolto dal carrello.
      if (isOrderLineError(error) && error.removeFromCart && error.productId) {
        removeProductLines(error.productId);
      }
      const loyaltyMessage = loyaltyUserMessage(error);
      if (loyaltyMessage) {
        setSubmissionError(loyaltyMessage);
        Alert.alert('Punti', loyaltyMessage, [{ text: 'OK' }]);
        return;
      }
      if (isAntiabuseError(error)) {
        setSubmissionError(error.message);
        Alert.alert('Errore', error.message, [{ text: 'OK' }]);
        return;
      }
      setSubmissionError(language === 'en'
        ? 'We could not confirm receipt of your order. Please try again. If the problem persists, contact the restaurant.'
        : 'Non abbiamo ricevuto la conferma del tuo ordine. Riprova. Se il problema continua, contatta la pizzeria.');
      Alert.alert(
        'Errore',
        i18n.cannotCreateOrder,
        [{ text: 'OK' }]
      );
    }
    } finally {
      confirmLockRef.current = false;
    }
  };

  const renderOrderTypeSelection = () => (
    <View className="flex-1">
      <ScrollView
        className="flex-1"
        contentContainerClassName="flex-grow px-6 py-5"
      >
        <View className="w-full max-w-[560px] self-center flex-1 justify-center">
          <Text className="text-2xl font-black text-center mb-2">{i18n.reviewTitle}</Text>
          <Text className="text-sm text-gray-600 text-center mb-8">
            {i18n.reviewSubtitle}
          </Text>

          <View className="gap-4">
            {/* Mangio Qui */}
            <Pressable
              className={`p-6 rounded-2xl border-2 items-center gap-3 shadow-sm active:scale-98 transition-transform ${
                orderType === 'eat_in' ? 'border-[#8d171e] bg-[#f9ecdd]' : 'border-border'
              }`}
              onPress={() => setOrderType('eat_in')}
            >
              <FontAwesome name="cutlery" size={28} color={orderType === 'eat_in' ? '#8d171e' : '#6b7280'} />
              <Text className="text-lg font-bold text-center">{i18n.dineInTitle}</Text>
              <Text className="text-muted-foreground text-sm text-center">{i18n.dineInSubtitle}</Text>
            </Pressable>

            {/* Da Asporto */}
            <Pressable
              className={`p-6 rounded-2xl border-2 items-center gap-3 shadow-sm active:scale-98 transition-transform ${
                orderType === 'take_away' ? 'border-[#8d171e] bg-[#f9ecdd]' : 'border-border'
              }`}
              onPress={() => setOrderType('take_away')}
            >
              <FontAwesome name="shopping-bag" size={28} color={orderType === 'take_away' ? '#8d171e' : '#6b7280'} />
              <Text className="text-lg font-bold text-center">{i18n.takeawayTitle}</Text>
              <Text className="text-muted-foreground text-sm text-center">{i18n.takeawaySubtitle}</Text>
            </Pressable>

            {/* Delivery */}
            <Pressable
              className={`p-6 rounded-2xl border-2 items-center gap-3 shadow-sm active:scale-98 transition-transform ${
                orderType === 'delivery' ? 'border-[#8d171e] bg-[#f9ecdd]' : 'border-border'
              }`}
              onPress={() => setOrderType('delivery')}
            >
              <FontAwesome name="motorcycle" size={28} color={orderType === 'delivery' ? '#8d171e' : '#6b7280'} />
              <Text className="text-lg font-bold text-center">{i18n.deliveryTitle}</Text>
              <Text className="text-muted-foreground text-sm text-center">{i18n.deliverySubtitle}</Text>
            </Pressable>
          </View>

          {isRestaurantTemporarilyClosed && (
            <View className="mt-4 bg-red-50 border border-red-200 rounded-xl p-3">
              <Text className="text-sm text-red-700">
                {availabilityError || i18n.unavailableRestaurantClosed}
              </Text>
            </View>
          )}
        </View>
      </ScrollView>

      <View
        className="border-t border-[#e1a255]/50 bg-[#f9ecdd] px-6 pt-4 shadow-2xl"
        style={{ paddingBottom: Math.max(16, insets.bottom + 12) }}
      >
        <View className="w-full max-w-[560px] self-center">
          <Button
            title={i18n.continue}
            variant="brand"
            size="cta"
            onPress={handleNextStep}
            disabled={isRestaurantTemporarilyClosed}
            className="w-full"
          />
        </View>
      </View>
    </View>
  );

  const renderTimeSelection = () => (
    <ScrollView
      className="flex-1"
      contentContainerClassName="p-6"
      contentContainerStyle={{ paddingBottom: Math.max(40, insets.bottom + 24) }}
    >
      <View className="w-full max-w-[560px] self-center">
        <Text className="text-3xl font-black text-gray-900 mb-2">{i18n.timeTitle}</Text>
        <Text className="text-base leading-6 text-gray-600 mb-5">{i18n.timeSubtitle}</Text>

        <View className="flex-row items-center gap-3 bg-white border border-[#e1a255]/40 rounded-xl p-3 mb-6">
          <View className="w-11 h-11 rounded-lg bg-[#f9ecdd] items-center justify-center">
            <FontAwesome
              name={orderType === 'eat_in' ? 'cutlery' : orderType === 'take_away' ? 'shopping-bag' : 'motorcycle'}
              size={20}
              color="#8d171e"
            />
          </View>
          <View className="flex-1">
            <Text className="text-xs font-semibold text-gray-500">{i18n.selectedService}</Text>
            <Text className="text-base font-bold text-gray-900">
              {orderType === 'eat_in' ? i18n.dineInTitle : orderType === 'take_away' ? i18n.takeawayTitle : i18n.deliveryTitle}
            </Text>
          </View>
          <FontAwesome name="check-circle" size={20} color="#8d171e" />
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: fulfillmentMode === 'asap' }}
          className={`min-h-[104px] rounded-2xl border-2 p-5 flex-row items-center gap-4 active:scale-[0.98] ${
            fulfillmentMode === 'asap' ? 'bg-[#f9ecdd] border-[#8d171e]' : 'bg-white border-gray-200'
          }`}
          onPress={() => {
            const firstAvailableSlot = availableTimeSlots.find((slot) => !disabledTimeSlots.includes(slot.key));
            setFulfillmentMode('asap');
            setHoursNotice(null);
            if (firstAvailableSlot) setAsapFulfillmentTimeIso(firstAvailableSlot.iso);
          }}
        >
          <View className="w-12 h-12 rounded-xl bg-white items-center justify-center border border-[#e1a255]/40">
            <FontAwesome name="bolt" size={21} color="#8d171e" />
          </View>
          <View className="flex-1">
            <Text className="text-lg font-extrabold text-gray-900">{i18n.asapLabel}</Text>
            <Text className="text-sm leading-5 text-gray-600 mt-1">{i18n.asapTimeHint}</Text>
            {availableTimeSlots.length > 0 && (
              <Text className="text-sm font-bold text-[#8d171e] mt-2">
                {formatLocalHourMinute(new Date(asapFulfillmentTimeIso || availableTimeSlots[0].iso))}
              </Text>
            )}
          </View>
          {fulfillmentMode === 'asap' && <FontAwesome name="check-circle" size={24} color="#8d171e" />}
        </Pressable>

        <Text className="text-base font-bold text-gray-900 mt-7 mb-3">{i18n.scheduledTimesTitle}</Text>
        <View className="flex-row flex-wrap justify-between gap-y-3">
          {availableTimeSlots.slice(0, 8).map((slot) => {
            const isSelected = fulfillmentMode === 'scheduled' && selectedFulfillmentTimeIso === slot.iso;
            const isDisabled = disabledTimeSlots.includes(slot.key);
            return (
              <Pressable
                key={slot.iso}
                accessibilityRole="button"
                accessibilityState={{ selected: isSelected, disabled: isDisabled }}
                disabled={isDisabled}
                className={`w-[48%] min-h-[58px] rounded-xl border-2 items-center justify-center active:scale-[0.98] ${
                  isSelected
                    ? 'bg-[#8d171e] border-[#8d171e]'
                    : isDisabled
                      ? 'bg-gray-100 border-gray-200 opacity-50'
                      : 'bg-white border-gray-200'
                }`}
                onPress={() => {
                  setFulfillmentMode('scheduled');
                  setSelectedFulfillmentTimeIso(slot.iso);
                  setHoursNotice(null);
                }}
              >
                <Text className={`text-base font-bold ${isSelected ? 'text-white' : 'text-gray-900'}`}>
                  {slot.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <Button
          title={i18n.pickTimeWithWheel}
          variant="outline"
          onPress={() => setShowFulfillmentPicker(true)}
          className="mt-4"
        />

        {(hoursNotice || isRestaurantTemporarilyClosed || availabilityError) && (
          <View accessibilityRole="alert" className="bg-red-50 border border-red-200 rounded-xl p-4 mt-4">
            <Text className="text-sm leading-5 text-red-700">
              {hoursNotice || availabilityError || i18n.unavailableRestaurantClosed}
            </Text>
          </View>
        )}
        {isCheckingAvailability && (
          <View className="flex-row items-center gap-2 mt-4">
            <FontAwesome name="clock-o" size={16} color="#92400e" />
            <Text className="text-sm text-amber-800">{i18n.checkingAvailability}</Text>
          </View>
        )}

        <View className="gap-4 mt-8 sm:flex-row">
          <Button
            title={i18n.back}
            variant="outline"
            onPress={handleBackStep}
            className="w-full sm:w-auto sm:flex-1"
            size="lg"
          />
          <Button
            title={i18n.continue}
            variant="brand"
            onPress={handleNextStep}
            disabled={isCheckingAvailability}
            className="w-full sm:w-auto sm:flex-1"
            size="cta"
          />
        </View>
      </View>
    </ScrollView>
  );

  const renderDetailsForm = () => (
    <ScrollView
      className="flex-1"
      contentContainerClassName="p-6"
      contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
    >
      <View className="flex-1 justify-center gap-4">
        <Text className="text-2xl font-bold text-center mb-2">{i18n.detailsTitle}</Text>

        {/* Nome */}
        <View>
          <Text className="text-sm font-medium mb-2">
            {orderType === 'eat_in' ? i18n.nameLabelOptional : i18n.nameLabelRequired}
          </Text>
          <TextInput
            className={`bg-background border rounded-xl px-4 py-3 text-base min-h-[56px] ${
              errors.name ? 'border-red-500 bg-red-50' : 'border-border'
            }`}
            placeholder={i18n.namePlaceholder}
            value={name}
            onChangeText={setName}
            autoCapitalize="words"
          />
          {errors.name && (
            <Text className="text-red-500 text-xs mt-1">
              {errors.name}
            </Text>
          )}
        </View>

        {/* Tavolo */}
        {orderType === 'eat_in' && (
          <View>
            <Text className="text-sm font-medium mb-2">{i18n.tableLabel}</Text>
            <TextInput
              className={`bg-background border rounded-xl px-4 py-3 text-base min-h-[56px] ${
                errors.tableNumber ? 'border-red-500 bg-red-50' : 'border-border'
              }`}
              placeholder={i18n.tablePlaceholder}
              keyboardType="number-pad"
              value={tableNumber}
              onChangeText={(text) => setTableNumber(text.replaceAll(/\D/g, ''))}
              maxLength={3}
            />
            {errors.tableNumber && (
              <Text className="text-red-500 text-xs mt-1">
                {errors.tableNumber}
              </Text>
            )}
          </View>
        )}

        {/* Telefono */}
        {(orderType === 'take_away' || orderType === 'delivery') && (
          <View>
            <View className="flex-row items-center gap-2 mb-2">
              <Text className="text-sm font-medium">{i18n.phoneLabel}</Text>
              {phoneClassification.kind !== 'unknown' && (
                <View className="bg-[#f9ecdd] border border-[#e1a255]/60 px-2 py-0.5 rounded-md">
                  <Text className="text-[10px] font-bold text-[#8d171e] uppercase">
                    {phoneClassification.label}
                  </Text>
                </View>
              )}
            </View>
            <View className="flex-row gap-2">
              <Pressable
                className={`min-h-[56px] min-w-[108px] rounded-xl border px-3 flex-row items-center justify-between ${
                  errors.phone ? 'border-red-500 bg-red-50' : 'border-border bg-background'
                }`}
                onPress={() => setShowPhonePrefixModal(true)}
              >
                <View className="flex-row items-center gap-1">
                  {getFlagImageUri(selectedPhonePrefix.countryCode) ? (
                    <Image
                      source={{ uri: getFlagImageUri(selectedPhonePrefix.countryCode)! }}
                      className="w-5 h-3 rounded-sm"
                      resizeMode="cover"
                    />
                  ) : (
                    <Text className="text-sm">{selectedPhonePrefix.flag}</Text>
                  )}
                  <Text className="text-sm font-semibold">{selectedPhonePrefix.dialCode}</Text>
                </View>
                <FontAwesome name="chevron-down" size={12} color="#6b7280" />
              </Pressable>
              <TextInput
                className={`flex-1 bg-background border rounded-xl px-4 py-3 text-base min-h-[56px] ${
                  errors.phone ? 'border-red-500 bg-red-50' : 'border-border'
                }`}
                placeholder={i18n.phonePlaceholder}
                keyboardType="phone-pad"
                value={phoneNumber}
                onChangeText={(text) => setPhoneNumber(text.replaceAll(/\D/g, ''))}
                maxLength={selectedPhonePrefix.maxDigits}
              />
            </View>
            {errors.phone && (
              <Text className="text-red-500 text-xs mt-1">
                {errors.phone}
              </Text>
            )}
          </View>
        )}

        {/* Cliente riconosciuto dal numero (solo admin/cassa) */}
        {isLookupEnabled && (recognizedCustomer || recognizedOrders.length > 0) && (
          <View className="bg-card border border-[#e1a255]/60 rounded-xl p-4 gap-2">
            <View className="flex-row items-center gap-2">
              <FontAwesome name="user-circle" size={16} color="#8d171e" />
              <Text className="font-bold text-base flex-1">{i18n.customerRecognized}</Text>
              {recognizedCustomer?.isRegistered && (
                <View className="bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md">
                  <Text className="text-[10px] font-bold text-emerald-700 uppercase">
                    {i18n.customerRegistered}
                  </Text>
                </View>
              )}
            </View>

            {recognizedCustomer && (
              <View>
                {recognizedCustomer.name && (
                  <Text className="text-sm font-semibold">{recognizedCustomer.name}</Text>
                )}
                {recognizedCustomer.address && (
                  <Text className="text-xs text-muted-foreground">{recognizedCustomer.address}</Text>
                )}
              </View>
            )}

            {recognizedCustomer && (
              <Button
                title={i18n.useCustomerData}
                variant="outline"
                onPress={applyCustomerData}
              />
            )}

            {recognizedOrders.length > 0 && (
              <View className="gap-2 mt-1">
                <Text className="text-xs font-bold text-muted-foreground uppercase">
                  {i18n.recentOrders}
                </Text>
                {recognizedOrders.slice(0, 3).map((pastOrder) => (
                  <View
                    key={pastOrder.id}
                    className="flex-row items-center justify-between bg-background border border-border rounded-lg p-2"
                  >
                    <View className="flex-1 mr-2">
                      <Text className="text-xs font-semibold">
                        {new Date(pastOrder.created_at).toLocaleDateString('it-IT')} · €{pastOrder.total_amount.toFixed(2)}
                      </Text>
                      <Text className="text-xs text-muted-foreground" numberOfLines={1}>
                        {pastOrder.items
                          .map((item) => `${item.quantity}x ${item.product?.name ?? '—'}`)
                          .join(', ')}
                      </Text>
                    </View>
                    <Pressable
                      className="bg-primary px-3 py-2 rounded-lg active:opacity-80"
                      onPress={() => handleReorder(pastOrder)}
                    >
                      <Text className="text-white text-xs font-bold">{i18n.reorder}</Text>
                    </Pressable>
                  </View>
                ))}
              </View>
            )}
          </View>
        )}

        {/* Indirizzo */}
        {orderType === 'delivery' && (
          <DeliveryAddressField
            label={i18n.addressLabel}
            placeholder={i18n.addressPlaceholder}
            address={address}
            onAddressChange={setAddress}
            civico={civico}
            onCivicoChange={setCivico}
            civicoLabel={i18n.civicoLabel}
            civicoPlaceholder={i18n.civicoPlaceholder}
            error={errors.address}
            civicoError={errors.civico}
            hasError={Boolean(errors.address)}
            hasCivicoError={Boolean(errors.civico)}
            mapHint={i18n.addressMapHint}
            searchingLabel={i18n.addressSearching}
            hint={i18n.deliveryZoneHint}
          />
        )}

        {/* Buttons */}
        <View className="gap-4 mt-6 sm:flex-row">
          <Button
            title={i18n.back}
            variant="outline"
            onPress={handleBackStep}
            className="w-full sm:w-auto sm:flex-1"
            size="lg"
          />
          <Button
            title={i18n.continue}
            variant="brand"
            onPress={handleNextStep}
            className="w-full sm:w-auto sm:flex-1"
            size="cta"
          />
        </View>
      </View>
    </ScrollView>
  );

  const renderPayment = () => (
    <ScrollView
      className="flex-1"
      contentContainerClassName="p-4"
      contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
    >
      {/* Order Summary - MOBILE OPTIMIZED (no sidebar) */}
      <View className="bg-card rounded-xl p-4 mb-4 border border-[#e1a255]/40">
        <Text className="text-base font-extrabold mb-3">
          {i18n.summaryTitle} ({orderType === 'eat_in' ? i18n.table : orderType === 'take_away' ? i18n.pickup : i18n.delivery})
        </Text>

        {/* Offline indicator - Compact */}
        {!isOnline && (
          <View className="bg-amber-100 border border-amber-300 rounded-lg p-3 mb-3 flex-row items-center gap-2">
            <FontAwesome name="wifi" size={18} color="#92400e" />
            <View>
              <Text className="font-bold text-amber-800 text-sm">{i18n.offline}</Text>
              <Text className="text-amber-700 text-xs">{i18n.offlineOrderSaved}</Text>
            </View>
          </View>
        )}

        {/* Items List - Compact */}
        <View className="gap-2 mb-3">
          {items.map((item, idx) => (
            <View key={idx} className="flex-row justify-between items-center py-2 border-b border-border last:border-0">
              <View className="flex-1">
                <Text className="text-sm font-medium" numberOfLines={1}>{item.product.name}</Text>
                <Text className="text-xs text-muted-foreground">x{item.quantity}</Text>
              </View>
              <Text className="text-sm font-bold">€{(getCartItemUnitPrice(item) * item.quantity).toFixed(2)}</Text>
            </View>
          ))}
        </View>

        {/* Totals */}
        <View className="pt-3 border-t border-border gap-2">
          <View className="flex-row justify-between items-center">
            <Text className="text-sm text-gray-600">{i18n.subtotal}</Text>
            <Text className="text-sm font-bold text-gray-900">€{totalAmount.toFixed(2)}</Text>
          </View>
          {appliedDeliveryFee > 0 && (
            <View className="flex-row justify-between items-center">
              <Text className="text-sm text-gray-600">{i18n.deliveryFee}</Text>
              <Text className="text-sm font-bold text-gray-900">€{appliedDeliveryFee.toFixed(2)}</Text>
            </View>
          )}
        </View>

        {/* Total */}
        <View className="flex-row justify-between items-center pt-3 border-t border-border">
          <Text className="text-base font-bold">{i18n.total}</Text>
          <Text className="text-2xl font-bold text-primary">€{checkoutTotal.toFixed(2)}</Text>
        </View>
      </View>

      {orderType === 'delivery' && (
        <View className="bg-card rounded-xl p-4 mb-4 border border-[#e1a255]/40">
          <Text className="text-base font-extrabold mb-2">{language === 'en' ? 'Delivery destination' : 'Indirizzo di consegna'}</Text>
          <View className="bg-[#f9ecdd] border border-[#e1a255]/60 rounded-xl p-3">
            <Text className="text-sm font-bold text-gray-900">
              {name || 'The Greenwich Loft'}
            </Text>
            <Text className="text-xs text-gray-600 mt-1">
              {fullDeliveryAddress || BRAND.address}
            </Text>
          </View>
        </View>
      )}

      {showPoints && loyalty.data ? (
        <View className="mb-4">
          <PointsRequestToggle
            balance={loyalty.data.balance}
            unit={loyalty.data.pointsPerRedeemUnit}
            redeemValueEur={loyalty.data.redeemValueEur}
            maxPoints={pointsMax}
            value={pointsRequested}
            onChange={setPointsRequested}
          />
        </View>
      ) : null}

      {/* Payment Methods */}
      <View className="mb-4">
        <Text className="text-lg font-bold mb-3">{i18n.paymentMethod}</Text>
        
        <View
          testID="pay-at-till-notice"
          className="p-4 rounded-xl border-2 flex-row items-center gap-3 bg-[#f9ecdd] border-[#8d171e]"
        >
          <FontAwesome name="money" size={22} color="#374151" />
          <View className="flex-1">
            <Text className="font-bold text-base">
              {language === 'en' ? PAY_AT_TILL_LABEL_EN : PAY_AT_TILL_LABEL_IT}
            </Text>
            <Text className="text-muted-foreground text-xs">
              {language === 'en' ? 'Cash or card at the counter. No online payment.' : 'Contanti o carta al banco. Nessun pagamento online.'}
            </Text>
          </View>
        </View>

        <View className="mt-4">
          <TurnstileWidget onToken={setTurnstileToken} resetKey={turnstileResetKey} />
        </View>

        {/* Footer Buttons */}
        <View className="gap-4 mt-6">
          {submissionError && (
            <View accessibilityRole="alert" className="rounded-xl bg-red-50 border border-red-200 p-3">
              <Text className="font-bold text-red-700">{language === 'en' ? 'Submission not confirmed' : 'Invio non confermato'}</Text>
              <Text className="text-red-700">{submissionError}</Text>
            </View>
          )}
          <Button
            title={i18n.back}
            variant="outline"
            onPress={handleBackStep}
            disabled={isProcessing}
            size="lg"
          />
          <Button
            title={isProcessing ? (language === 'en' ? 'Sending…' : 'Invio in corso…') : (isOnline ? i18n.confirmOrder : i18n.saveOrder)}
            variant="brand"
            onPress={handlePayment}
            disabled={isProcessing}
            accessibilityState={{ disabled: isProcessing, busy: isProcessing }}
            size="cta"
          />
        </View>
      </View>
    </ScrollView>
  );

  return (
    <>
      <PageTitle page="checkout" />
      {/* Hide Expo Router default header */}
      <Stack.Screen options={{ headerShown: false }} />
      
      <View className="flex-1 bg-[#f9ecdd]">
        {/* Custom Header with Back Button and Title */}
        <View className="pt-4 pb-3 border-b border-[#e1a255]/40 bg-white">
          <View className="flex-row items-center justify-between px-4 mb-2">
            <Pressable onPress={handleBackStep} className="p-2">
              <FontAwesome name="arrow-left" size={20} color="#000" />
            </Pressable>
            <Text className="text-xl font-bold flex-1 text-center">
              {step === 'type'
                ? i18n.reviewTitle
                : step === 'time'
                  ? i18n.timeTitle
                  : step === 'details'
                    ? i18n.detailsTitle
                    : i18n.paymentTitle}
            </Text>
            <View className="w-10" />
          </View>
          <View className="flex-row gap-2 justify-center">
            <View className={`h-2 w-12 rounded-full ${step === 'type' ? 'bg-primary' : 'bg-primary/30'}`} />
            <View className={`h-2 w-12 rounded-full ${step === 'time' ? 'bg-primary' : 'bg-primary/30'}`} />
            <View className={`h-2 w-12 rounded-full ${step === 'details' ? 'bg-primary' : 'bg-primary/30'}`} />
            <View className={`h-2 w-12 rounded-full ${step === 'payment' ? 'bg-primary' : 'bg-primary/30'}`} />
          </View>
        </View>

        {step === 'type' && renderOrderTypeSelection()}
        {step === 'time' && renderTimeSelection()}
        {step === 'details' && renderDetailsForm()}
        {step === 'payment' && renderPayment()}

        <Modal
          transparent
          animationType="slide"
          visible={showPhonePrefixModal}
          onRequestClose={() => setShowPhonePrefixModal(false)}
        >
          <View className="flex-1 bg-black/35 justify-end">
            <View
              className="bg-white rounded-t-2xl px-4 pt-4 border-t border-[#e1a255]/40"
              style={{ paddingBottom: insets.bottom + 16 }}
            >
              <Text className="text-base font-bold mb-3">{i18n.phonePrefixLabel}</Text>
              <TextInput
                className="bg-background border border-border rounded-xl px-4 py-3 text-base min-h-[52px] mb-3"
                placeholder={language === 'en' ? 'Search country or prefix' : 'Cerca paese o prefisso'}
                value={phonePrefixSearch}
                onChangeText={setPhonePrefixSearch}
                autoCapitalize="none"
                autoCorrect={false}
              />
              <ScrollView className="max-h-[320px]">
                {filteredPhonePrefixOptions.map((option) => (
                  <Pressable
                    key={option.id}
                    className={`h-12 px-3 rounded-lg flex-row items-center justify-between mb-2 ${
                      selectedPhoneOptionId === option.id ? 'bg-[#f9ecdd] border border-[#e1a255]/60' : 'bg-gray-50'
                    }`}
                    onPress={() => {
                      setSelectedPhoneOptionId(option.id);
                      setShowPhonePrefixModal(false);
                      setPhonePrefixSearch('');
                    }}
                  >
                    <View className="flex-row items-center gap-2 flex-1">
                      {getFlagImageUri(option.countryCode) ? (
                        <Image
                          source={{ uri: getFlagImageUri(option.countryCode)! }}
                          className="w-6 h-4 rounded-sm"
                          resizeMode="cover"
                        />
                      ) : (
                        <Text className="text-sm">{option.flag}</Text>
                      )}
                      <Text className="text-sm font-medium flex-1" numberOfLines={1}>
                        {option.countryName}
                      </Text>
                    </View>
                    <Text className="text-sm text-gray-700">{option.dialCode}</Text>
                  </Pressable>
                ))}
                {filteredPhonePrefixOptions.length === 0 && (
                  <View className="h-16 items-center justify-center">
                    <Text className="text-sm text-gray-500">
                      {language === 'en' ? 'No countries found' : 'Nessun paese trovato'}
                    </Text>
                  </View>
                )}
              </ScrollView>
              <Button
                title={language === 'en' ? 'Close' : 'Chiudi'}
                variant="outline"
                size="lg"
                onPress={() => {
                  setShowPhonePrefixModal(false);
                  setPhonePrefixSearch('');
                }}
                className="mt-2"
              />
            </View>
          </View>
        </Modal>

        <TimeWheelModal
          visible={showFulfillmentPicker}
          title={i18n.selectTimePlaceholder}
          confirmLabel={i18n.continue}
          hourMin={0}
          hourMax={23}
          minuteStep={5}
          initialHour={
            selectedFulfillmentTimeIso
              ? new Date(selectedFulfillmentTimeIso).getHours()
              : new Date().getHours()
          }
          initialMinute={
            selectedFulfillmentTimeIso
              ? new Date(selectedFulfillmentTimeIso).getMinutes()
              : 0
          }
          onClose={() => setShowFulfillmentPicker(false)}
          onConfirm={(hour, minute) => {
            const requestedKey = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
            const candidate = availableTimeSlots.find((slot) => slot.key === requestedKey && !disabledTimeSlots.includes(slot.key));
            setShowFulfillmentPicker(false);
            if (!candidate) {
              const outside = !availableTimeSlots.some((slot) => slot.key === requestedKey);
              const reason = outside ? i18n.unavailableOutsideWorkingHours : i18n.unavailableSlotDisabled;
              const message = customerHoursNotice(reason, language === 'en' ? 'en' : 'it');
              setHoursNotice(message);
              setAvailabilityError(message);
              Alert.alert(i18n.timeTitle, reason, [{ text: 'OK' }]);
              return;
            }
            setHoursNotice(null);
            setFulfillmentMode('scheduled');
            setSelectedFulfillmentTimeIso(candidate.iso);
          }}
        />

        <Modal
          transparent
          animationType="fade"
          visible={isProcessing}
          onRequestClose={() => undefined}
        >
          <View className="flex-1 bg-black/45 items-center justify-center p-6">
            <View className="w-full max-w-[360px] bg-white rounded-2xl border border-[#e1a255]/40 p-5">
              <View className="w-12 h-12 rounded-full bg-[#f9ecdd] items-center justify-center self-center mb-3">
                <ActivityIndicator color="#8d171e" />
              </View>
              <Text className="text-xl font-extrabold text-center text-gray-900">
                {i18n.orderSendingTitle}
              </Text>
              <Text className="text-sm text-gray-600 text-center mt-2">
                {i18n.orderSendingMessage}
              </Text>
            </View>
          </View>
        </Modal>

        <StatusBar style={Platform.OS === 'ios' ? 'light' : 'auto'} />
      </View>
    </>
  );
}
