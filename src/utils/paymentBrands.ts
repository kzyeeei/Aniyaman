interface PaymentBrand {
  key: string;
  name: string;
  color: string;
  /** Logo file under /public/payment-logos. */
  logo: string;
  /** 'wordmark' sits on a white chip; 'tile' is a full-bleed square logo (has its own background). */
  shape: 'wordmark' | 'tile';
}

const PAYMENT_BRANDS: readonly PaymentBrand[] = [
  { key: 'gcash', name: 'GCash', color: '#007DFE', logo: '/payment-logos/gcash.webp', shape: 'wordmark' },
  { key: 'maya', name: 'Maya', color: '#00A86B', logo: '/payment-logos/maya.webp', shape: 'tile' },
  { key: 'qrph', name: 'QRPh', color: '#1D4ED8', logo: '/payment-logos/qrph.svg', shape: 'wordmark' },
  { key: 'bdo', name: 'BDO', color: '#0B3A8C', logo: '/payment-logos/bdo.svg', shape: 'wordmark' },
  { key: 'bpi', name: 'BPI', color: '#B5121B', logo: '/payment-logos/bpi.webp', shape: 'wordmark' },
  { key: 'landbank', name: 'Landbank', color: '#00844A', logo: '/payment-logos/landbank.webp', shape: 'wordmark' },
  { key: 'metrobank', name: 'Metrobank', color: '#1F3E8E', logo: '/payment-logos/metrobank.webp', shape: 'tile' },
  { key: 'unionbank', name: 'UnionBank', color: '#E8590C', logo: '/payment-logos/unionbank.webp', shape: 'tile' },
  { key: 'bayad', name: 'Bayad Center', color: '#D9232D', logo: '/payment-logos/bayad.svg', shape: 'wordmark' },
  { key: 'cebuana', name: 'Cebuana Lhuillier', color: '#956A00', logo: '/payment-logos/cebuana.webp', shape: 'tile' },
  { key: 'palawan', name: 'Palawan Express', color: '#D71920', logo: '/payment-logos/palawan.webp', shape: 'wordmark' },
  { key: '7eleven', name: '7-Eleven CLiQQ', color: '#0F7B4B', logo: '/payment-logos/7eleven.svg', shape: 'wordmark' },
];

export function getPaymentBrand(provider: string | null | undefined): PaymentBrand | null {
  const normalized = (provider ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!normalized) return null;
  return PAYMENT_BRANDS.find((brand) => normalized.startsWith(brand.key)) ?? null;
}
