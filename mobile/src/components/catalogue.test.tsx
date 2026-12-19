import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, within } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { Dimensions, StyleSheet } from "react-native";

import BrowseScreen from "../../app/(app)/(tabs)/categories";
import HomeScreen from "../../app/(app)/(tabs)/index";
import CategoryScreen from "../../app/(app)/category/[id]";
import ProductScreen from "../../app/(app)/product/[id]";
import ProductsScreen from "../../app/(app)/products";
import { ApiError } from "../lib/api";
import { formatMoney } from "../lib/format";
import { ToastProvider } from "./Toast";

// The real icon font loads asynchronously and updates state outside act().
jest.mock("@expo/vector-icons", () => {
  const { Text: NativeText } = jest.requireActual("react-native");
  return { Ionicons: ({ name, ...rest }: { name: string }) => <NativeText {...rest}>{name}</NativeText> };
});
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("expo-linear-gradient", () => {
  const { View } = jest.requireActual("react-native");
  return { LinearGradient: View };
});
jest.mock("expo-status-bar", () => ({ StatusBar: () => null }));
jest.mock("expo-image", () => {
  const { View } = jest.requireActual("react-native");
  return { Image: View };
});
jest.mock("../lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: () => Promise.resolve({ data: { session: { access_token: "test-token" } } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }),
    },
  },
}));

const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn() };
let mockParams: Record<string, string> = {};
jest.mock("expo-router", () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => mockParams,
  useFocusEffect: (effect: () => void | (() => void)) => jest.requireActual("react").useEffect(effect, [effect]),
}));

jest.mock("../auth/AuthProvider", () => ({
  useAuth: () => ({ status: "member", me: { business_name: "Ramesh Traders" } }),
}));

const mockApiJson = jest.fn();
jest.mock("../lib/api", () => {
  const actual = jest.requireActual("../lib/api");
  return {
    ...actual,
    apiBaseUrl: () => "http://api.test",
    apiJson: (...args: unknown[]) => mockApiJson(...args),
  };
});

const HIDDEN = { includeHiddenElements: true } as const;

// ---- server fakes ----------------------------------------------------------------------------

const TEA = {
  id: "tea-id",
  sku: "TEA-250",
  name: "Premium Tea",
  unit: "250 g",
  pack_size: "Carton of 12",
  icon: "🍵",
  thumb_url: null,
  price: "100.00",
  mrp: "125.00",
  gst_rate: "5.00",
  moq: 12,
  qty_step: 12,
  stock_status: "in_stock",
};

const DETAIL = {
  ...TEA,
  description: "Fresh CTC leaf tea.",
  hsn_code: "0902",
  category_id: "tea",
  category_name: "Tea",
  images: [] as { thumb_url: string; full_url: string }[],
};

const EMPTY_CART = { lines: [], item_count: 0, subtotal: "0.00", gst_total: "0.00", total: "0.00", has_issues: false };

function cartWith(product: typeof TEA, quantity: number) {
  const sub = Number(product.price) * quantity;
  const gst = (sub * Number(product.gst_rate)) / 100;
  return {
    lines: [
      {
        product_id: product.id,
        sku: product.sku,
        name: product.name,
        unit: product.unit,
        pack_size: product.pack_size,
        icon: product.icon,
        thumb_url: null,
        price: product.price,
        gst_rate: product.gst_rate,
        moq: product.moq,
        qty_step: product.qty_step,
        quantity,
        line_subtotal: sub.toFixed(2),
        line_gst: gst.toFixed(2),
        line_total: (sub + gst).toFixed(2),
        stock_status: product.stock_status,
        issues: [],
      },
    ],
    item_count: 1,
    subtotal: sub.toFixed(2),
    gst_total: gst.toFixed(2),
    total: (sub + gst).toFixed(2),
    has_issues: false,
  };
}

interface World {
  home: unknown;
  /** Thrown by GET /home when set. */
  homeError: unknown;
  /** GET /home never answers while set (the loading state stays on screen). */
  homeHeld: boolean;
  /** How many times GET /home was called. */
  homeCalls: number;
  products: unknown;
  cart: unknown;
  puts: { path: string; body: unknown }[];
  putError: unknown;
  /** Paths that answer with a network error until cleared. */
  failing: Set<string>;
  categories: unknown;
  /** Answers GET /products?... for the list screen (page_size 20). Throw to fail. */
  list: (params: URLSearchParams) => unknown;
  listCalls: string[];
  /** GET /products/{id}: the detail, or an error to throw. */
  detail: unknown;
}

let world: World;

function resetWorld() {
  world = {
    home: { banners: [], product_of_the_day: null, featured: [], categories: [] },
    homeError: null,
    homeHeld: false,
    homeCalls: 0,
    products: { items: [TEA], page: 1, page_size: 8, total: 1 },
    cart: EMPTY_CART,
    puts: [],
    putError: null,
    failing: new Set(),
    categories: [],
    list: () => ({ items: [TEA], page: 1, page_size: 20, total: 1 }),
    listCalls: [],
    detail: DETAIL,
  };
}

mockApiJson.mockImplementation(async (path: string, init?: RequestInit) => {
  if (init?.method === "PUT") {
    world.puts.push({ path, body: JSON.parse(String(init.body)) });
    if (world.putError) throw world.putError;
    const body = JSON.parse(String(init.body)) as { quantity: number };
    world.cart = cartWith(TEA, body.quantity);
    return world.cart;
  }
  if (world.failing.has(path)) throw new ApiError(0, "network_error", "Cannot reach the server.");
  if (path === "/home") {
    world.homeCalls += 1;
    if (world.homeHeld) return new Promise(() => undefined);
    if (world.homeError) throw world.homeError;
    return world.home;
  }
  if (path.startsWith("/products?page_size=8")) return world.products;
  if (path === "/categories") return world.categories;
  if (path.startsWith("/products/")) {
    if (world.detail instanceof Error) throw world.detail;
    return world.detail;
  }
  if (path.startsWith("/products?")) {
    world.listCalls.push(path);
    return world.list(new URLSearchParams(path.split("?")[1]));
  }
  if (path === "/cart") return world.cart;
  if (path === "/me/notifications/unread-count") return { unread_count: 0 };
  throw new Error(`unexpected request ${path}`);
});

async function renderWithApp(node: ReactNode) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } } });
  return await render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>{node}</ToastProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = {};
  resetWorld();
});

// ---- Task 1: the tracer ------------------------------------------------------------------------

describe("tracer: Home, ADD, the server cart and the cart bar", () => {
  it("adds exactly the MOQ to the server cart and shows the green bar from the server's figures", async () => {
    await renderWithApp(<HomeScreen />);

    const add = await screen.findByRole("button", { name: "Add Premium Tea 250 g to cart" });
    expect(screen.queryByText("In cart 12")).toBeNull();
    expect(screen.queryByText("View cart")).toBeNull();

    await act(async () => {
      await fireEvent.press(add);
    });

    expect(world.puts).toEqual([{ path: "/cart/items/tea-id", body: { quantity: 12 } }]);
    expect(await screen.findByText("Added 12 × Premium Tea 250 g to your cart.")).toBeTruthy();
    expect(await screen.findByText("In cart 12")).toBeTruthy();
    expect(screen.getByText("1 item")).toBeTruthy();
    expect(screen.getByText("₹1,260.00 incl. GST")).toBeTruthy();
    expect(screen.getByLabelText("View cart, 1 item, total ₹1,260.00 including GST")).toBeTruthy();

    await fireEvent.press(screen.getByText("View cart"));
    expect(mockRouter.push).toHaveBeenCalledWith("/cart");
  });

  it("never sends a price or total, only the quantity", async () => {
    await renderWithApp(<HomeScreen />);
    await act(async () => {
      await fireEvent.press(await screen.findByRole("button", { name: "Add Premium Tea 250 g to cart" }));
    });
    expect(Object.keys(world.puts[0].body as object)).toEqual(["quantity"]);
  });

  it("answers a refused add with the shop's words and leaves ADD in place", async () => {
    world.putError = new ApiError(409, "insufficient_stock", "Not enough stock");
    await renderWithApp(<HomeScreen />);
    await act(async () => {
      await fireEvent.press(await screen.findByRole("button", { name: "Add Premium Tea 250 g to cart" }));
    });
    expect(await screen.findByText("We do not have that much in stock. Try a smaller quantity.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add Premium Tea 250 g to cart" })).toBeTruthy();
    expect(screen.queryByText("View cart")).toBeNull();
  });

  it("formats lakh money from a string", () => {
    expect(formatMoney("123456.5")).toBe("₹1,23,456.50");
  });
});

// ---- Home states -------------------------------------------------------------------------------

describe("Home states (A5)", () => {
  it("shows the header at once with skeletons while loading, then the sections", async () => {
    world.homeHeld = true; // /home never answers
    await renderWithApp(<HomeScreen />);
    expect(screen.getByLabelText("Delivering to Ramesh Traders")).toBeTruthy();
    expect(screen.getAllByTestId("skeleton-tile")).toHaveLength(5);
    expect(screen.getAllByTestId("skeleton-card")).toHaveLength(4);
  });

  it("shows Shop by category, See all categories, the 8-product grid and See all products", async () => {
    world.home = {
      banners: [],
      product_of_the_day: null,
      featured: [],
      categories: [
        { id: "c1", name: "Tea", slug: "tea", icon: "🍵", sort_order: 1, children: [] },
        { id: "c2", name: "Rice", slug: "rice", icon: "🍚", sort_order: 2, children: [{ id: "c3", name: "Basmati", slug: "b", icon: null, sort_order: 1 }] },
      ],
    };
    await renderWithApp(<HomeScreen />);
    expect(await screen.findByText("Shop by category")).toBeTruthy();
    expect(screen.getByText("See all categories")).toBeTruthy();
    expect(screen.getByText("Products")).toBeTruthy();
    expect(screen.getByText("See all products")).toBeTruthy();

    await fireEvent.press(screen.getByLabelText("Tea"));
    expect(mockRouter.push).toHaveBeenLastCalledWith({ pathname: "/products", params: { categoryId: "c1", title: "Tea" } });
    await fireEvent.press(screen.getByLabelText("Rice"));
    expect(mockRouter.push).toHaveBeenLastCalledWith("/category/c2");
    await fireEvent.press(screen.getByText("See all categories"));
    expect(mockRouter.push).toHaveBeenLastCalledWith("/categories");
  });

  it("uses the Featured products title when the server sends featured products", async () => {
    world.home = { banners: [], product_of_the_day: null, featured: [TEA], categories: [] };
    await renderWithApp(<HomeScreen />);
    expect(await screen.findByText("Featured products")).toBeTruthy();
  });

  it("renders no banner and no product-of-the-day gap while both are empty", async () => {
    await renderWithApp(<HomeScreen />);
    await screen.findByText("Products");
    expect(screen.queryByText("Product of the day")).toBeNull();
    expect(screen.queryByTestId("banner-slot")).toBeNull();
  });

  it("shows ErrorState below the header when the shop cannot be loaded, and retries", async () => {
    world.failing.add("/home");
    await renderWithApp(<HomeScreen />);
    expect(await screen.findByText("We could not load the shop")).toBeTruthy();
    expect(screen.getByLabelText("Delivering to Ramesh Traders")).toBeTruthy();
    world.failing.clear();
    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: "Try loading again" }));
    });
    expect(await screen.findByText("Products")).toBeTruthy();
  });

  it("shows the empty catalogue copy", async () => {
    world.products = { items: [], page: 1, page_size: 8, total: 0 };
    await renderWithApp(<HomeScreen />);
    expect(await screen.findByText("No products yet")).toBeTruthy();
    expect(screen.getByText("The shop has not added products yet. Please check again soon.")).toBeTruthy();
  });

  it("keeps the business name on one line and speaks it in full", async () => {
    await renderWithApp(<HomeScreen />);
    const name = await screen.findByText("Ramesh Traders");
    expect(name.props.numberOfLines).toBe(1);
    expect(screen.getByLabelText("Delivering to Ramesh Traders")).toBeTruthy();
  });

  it("opens Products with the keyboard from the search bar", async () => {
    await renderWithApp(<HomeScreen />);
    await fireEvent.press(await screen.findByLabelText("Search products"));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: "/products", params: { autofocus: "1" } });
  });

  it("has no ADD button for an out-of-stock product and shows its chip", async () => {
    world.products = { items: [{ ...TEA, stock_status: "out_of_stock" }], page: 1, page_size: 8, total: 1 };
    await renderWithApp(<HomeScreen />);
    expect(await screen.findByText("Out of stock")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add Premium Tea 250 g to cart" })).toBeNull();
  });
});

// ---- Phase 4: the owner's banners, product of the day and featured products (A6) -----------------------

function banner(n: number, extra: Record<string, unknown> = {}) {
  return {
    id: `b${n}`,
    title: `Offer ${n}`,
    subtitle: null,
    image_url: `/media/banners/b${n}/full`,
    link_type: "none",
    link_id: null,
    link_name: null,
    ...extra,
  };
}

const DIWALI = banner(1, {
  title: "Diwali offer",
  link_type: "product",
  link_id: "tea-id",
  link_name: "Premium Tea 250 g",
});

describe("tracer: a live banner opens its product", () => {
  it("shows the banner as a labelled button with the authenticated photo and opens the product", async () => {
    world.home = { banners: [DIWALI], product_of_the_day: null, featured: [], categories: [] };
    await renderWithApp(<HomeScreen />);

    const button = await screen.findByRole("button", { name: "Diwali offer. Opens Premium Tea 250 g" });
    const photo = await screen.findByTestId("banner-photo");
    expect(photo.props.source.uri).toBe("http://api.test/media/banners/b1/full");
    expect(photo.props.source.headers).toEqual({ Authorization: "Bearer test-token" });
    expect(photo.props.source.cacheKey).toBe("/media/banners/b1/full");

    await fireEvent.press(button);
    expect(mockRouter.push).toHaveBeenLastCalledWith("/product/tea-id");
  });

  it("renders nothing, and no gap element, when there are no banners", async () => {
    await renderWithApp(<HomeScreen />);
    await screen.findByText("Products");
    expect(screen.queryByTestId("banner-slot")).toBeNull();
    expect(screen.queryByTestId("banner-card")).toBeNull();
    expect(screen.queryByTestId("banner-dot")).toBeNull();
  });
});

const DOT_ACTIVE = "#c2410c";
const DOT_IDLE = "#dfe6f1";

function dotColors() {
  return screen.getAllByTestId("banner-dot", HIDDEN).map((dot) => StyleSheet.flatten(dot.props.style).backgroundColor);
}

describe("Banners (A6)", () => {
  it("snaps card by card, shows dots only for 2 or more, and announces Banner 2 of 2", async () => {
    world.home = { banners: [banner(1), banner(2)], product_of_the_day: null, featured: [], categories: [] };
    await renderWithApp(<HomeScreen />);
    await screen.findByTestId("banner-slot");
    const list = screen.getByTestId("banner-list");
    const cardWidth = Math.round(Dimensions.get("window").width * 0.88);
    expect(list.props.snapToInterval).toBe(cardWidth + 12);
    expect(list.props.decelerationRate).toBe("fast");
    expect(list.props.horizontal).toBe(true);
    expect(dotColors()).toEqual([DOT_ACTIVE, DOT_IDLE]);
    expect(list.props.accessibilityValue).toEqual({ text: "Banner 1 of 2" });

    await act(async () => {
      await fireEvent(list, "momentumScrollEnd", { nativeEvent: { contentOffset: { x: cardWidth + 12 } } });
    });
    expect(dotColors()).toEqual([DOT_IDLE, DOT_ACTIVE]);
    expect(screen.getByTestId("banner-list").props.accessibilityValue).toEqual({ text: "Banner 2 of 2" });
  });

  it("draws no dots for a single banner", async () => {
    world.home = { banners: [banner(1)], product_of_the_day: null, featured: [], categories: [] };
    await renderWithApp(<HomeScreen />);
    await screen.findByTestId("banner-slot");
    expect(screen.queryAllByTestId("banner-dot", HIDDEN)).toHaveLength(0);
  });

  it("puts the title and subtitle (2 lines each) on the dark strip", async () => {
    world.home = {
      banners: [banner(1, { title: "Big Diwali sale on every tea pack", subtitle: "Until Sunday" })],
      product_of_the_day: null,
      featured: [],
      categories: [],
    };
    await renderWithApp(<HomeScreen />);
    const strip = await screen.findByTestId("banner-strip");
    expect(StyleSheet.flatten(strip.props.style).backgroundColor).toBe("rgba(20,32,51,0.72)");
    const title = within(strip).getByText("Big Diwali sale on every tea pack");
    expect(title.props.numberOfLines).toBe(2);
    expect(within(strip).getByText("Until Sunday").props.numberOfLines).toBe(2);
  });

  it("has no strip and the label Offer from the shop when there is no title or subtitle", async () => {
    world.home = {
      banners: [banner(1, { title: "", subtitle: null })],
      product_of_the_day: null,
      featured: [],
      categories: [],
    };
    await renderWithApp(<HomeScreen />);
    expect(await screen.findByRole("image", { name: "Offer from the shop" })).toBeTruthy();
    expect(screen.queryByTestId("banner-strip")).toBeNull();
  });

  it("is an image, not a button, when the banner has no link", async () => {
    world.home = { banners: [banner(1, { title: "Spring sale" })], product_of_the_day: null, featured: [], categories: [] };
    await renderWithApp(<HomeScreen />);
    const card = await screen.findByRole("image", { name: "Spring sale" });
    expect(card).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Spring sale/ })).toBeNull();
    await fireEvent.press(card);
    expect(mockRouter.push).not.toHaveBeenCalled();
  });

  it("shows the peach card with ink text when the photo fails", async () => {
    world.home = {
      banners: [banner(1, { title: "Diwali offer", subtitle: "Big savings" })],
      product_of_the_day: null,
      featured: [],
      categories: [],
    };
    await renderWithApp(<HomeScreen />);
    await fireEvent(await screen.findByTestId("banner-photo"), "error");
    expect(screen.queryByTestId("banner-photo")).toBeNull();
    expect(screen.queryByTestId("banner-strip")).toBeNull();
    const fallback = await screen.findByTestId("banner-fallback-text");
    expect(StyleSheet.flatten(within(fallback).getByText("Diwali offer").props.style).color).toBe("#232a31");
    expect(StyleSheet.flatten(within(fallback).getByText("Big savings").props.style).color).toBe("#232a31");
  });

  it("opens a parent category banner on Category and a sub-category banner on Products", async () => {
    world.home = {
      banners: [
        banner(1, { title: "Rice deals", link_type: "category", link_id: "c2", link_name: "Rice" }),
        banner(2, { title: "Basmati deals", link_type: "category", link_id: "c3", link_name: "Basmati" }),
      ],
      product_of_the_day: null,
      featured: [],
      categories: [
        { id: "c2", name: "Rice", slug: "rice", icon: "🍚", sort_order: 2, children: [{ id: "c3", name: "Basmati", slug: "b", icon: null, sort_order: 1 }] },
      ],
    };
    await renderWithApp(<HomeScreen />);
    await fireEvent.press(await screen.findByRole("button", { name: "Rice deals. Opens Rice" }));
    expect(mockRouter.push).toHaveBeenLastCalledWith("/category/c2");
    await fireEvent.press(screen.getByRole("button", { name: "Basmati deals. Opens Basmati" }));
    expect(mockRouter.push).toHaveBeenLastCalledWith({ pathname: "/products", params: { categoryId: "c3", title: "Basmati" } });
  });

  it("opens Product detail for a banner link to a product that is hidden now, which shows the not-found state", async () => {
    world.home = {
      banners: [banner(1, { title: "Old offer", link_type: "product", link_id: "gone", link_name: "Old tea" })],
      product_of_the_day: null,
      featured: [],
      categories: [],
    };
    await renderWithApp(<HomeScreen />);
    await fireEvent.press(await screen.findByRole("button", { name: "Old offer. Opens Old tea" }));
    expect(mockRouter.push).toHaveBeenLastCalledWith("/product/gone");

    mockParams = { id: "gone" };
    world.detail = new ApiError(404, "not_found", "Not found");
    await renderWithApp(<ProductScreen />);
    expect(await screen.findByText("We could not find that product")).toBeTruthy();
  });
});

describe("Product of the day (A6)", () => {
  const POTD = { ...TEA, discount_label: "10% OFF" };

  it("shows its section, the real price with GST, the discount tag and a full spoken label", async () => {
    world.home = { banners: [], product_of_the_day: POTD, featured: [], categories: [] };
    await renderWithApp(<HomeScreen />);
    expect(await screen.findByText("Product of the day")).toBeTruthy();
    const card = screen.getByLabelText("Product of the day: Premium Tea 250 g, ₹100.00, 10% OFF");
    expect(card.props.accessibilityRole).toBe("button");
    expect(within(card).getByText("Premium Tea 250 g").props.numberOfLines).toBe(2);
    expect(within(card).getByText("₹100.00")).toBeTruthy();
    expect(within(card).getByText("+ 5% GST")).toBeTruthy();
    expect(within(card).getByText("10% OFF")).toBeTruthy();
    expect(within(card).queryByText("In stock")).toBeNull();
    // The tag is a pill: accent fill, white text.
    const pill = within(card).getByTestId("discount-tag");
    expect(StyleSheet.flatten(pill.props.style)).toMatchObject({ backgroundColor: "#c2410c", borderRadius: 8 });
    expect(StyleSheet.flatten(within(pill).getByText("10% OFF").props.style).color).toBe("#ffffff");

    await fireEvent.press(card);
    expect(mockRouter.push).toHaveBeenLastCalledWith("/product/tea-id");
  });

  it("keeps the price when there is no label and leaves the label out of the spoken text", async () => {
    world.home = { banners: [], product_of_the_day: { ...TEA, discount_label: null }, featured: [], categories: [] };
    await renderWithApp(<HomeScreen />);
    expect(await screen.findByLabelText("Product of the day: Premium Tea 250 g, ₹100.00")).toBeTruthy();
    expect(screen.queryByTestId("discount-tag")).toBeNull();
  });

  it("shows the stock chip when the product of the day is not in stock", async () => {
    world.home = {
      banners: [],
      product_of_the_day: { ...POTD, stock_status: "out_of_stock" },
      featured: [],
      categories: [],
    };
    await renderWithApp(<HomeScreen />);
    const card = await screen.findByLabelText(/^Product of the day: Premium Tea 250 g/);
    expect(within(card).getByText("Out of stock")).toBeTruthy();
  });

  it("keeps a 20-character label on one line beside the price", async () => {
    world.home = {
      banners: [],
      product_of_the_day: { ...TEA, discount_label: "Special price 20 off" },
      featured: [],
      categories: [],
    };
    await renderWithApp(<HomeScreen />);
    const card = await screen.findByLabelText(/^Product of the day: Premium Tea 250 g/);
    const label = within(card).getByText("Special price 20 off");
    expect(label.props.numberOfLines).toBe(1);
    // A long label sits in the text column on the price line, so it never squeezes the name.
    expect(within(within(card).getByTestId("potd-price-row")).getByText("Special price 20 off")).toBeTruthy();
  });

  it("renders nothing when there is no product of the day", async () => {
    await renderWithApp(<HomeScreen />);
    await screen.findByText("Products");
    expect(screen.queryByText("Product of the day")).toBeNull();
    expect(screen.queryByLabelText(/^Product of the day:/)).toBeNull();
  });

  it("shows a product that is both the product of the day and featured in both places", async () => {
    const both = { ...product(1), discount_label: "5% OFF" };
    world.home = { banners: [], product_of_the_day: both, featured: [both, product(2)], categories: [] };
    await renderWithApp(<HomeScreen />);
    expect(await screen.findByText("Featured products")).toBeTruthy();
    expect(screen.getAllByText("Product 1")).toHaveLength(2);
  });
});

describe("Featured products (A6, D-16)", () => {
  it("shows a 2-column grid in the admin's order with the tag on the labelled card only", async () => {
    world.home = {
      banners: [],
      product_of_the_day: null,
      featured: [product(3), { ...product(1), discount_label: "10% OFF" }, product(2)],
      categories: [],
    };
    await renderWithApp(<HomeScreen />);
    expect(await screen.findByText("Featured products")).toBeTruthy();
    expect(screen.queryByText("Products")).toBeNull();

    const cards = screen.getAllByTestId("product-card");
    expect(cards).toHaveLength(3);
    expect(cards.map((card) => within(card).getAllByText(/^Product \d$/)[0].props.children)).toEqual([
      "Product 3",
      "Product 1",
      "Product 2",
    ]);

    // The tag is on the labelled card, hidden from TalkBack because the label is in the card's spoken label.
    expect(within(cards[1]).getByText("10% OFF", HIDDEN)).toBeTruthy();
    expect(within(cards[0]).queryByText("10% OFF", HIDDEN)).toBeNull();
    expect(screen.getByLabelText("Product 1, ₹100.00 plus 5% GST, 10% OFF")).toBeTruthy();
    expect(screen.getByLabelText("Product 3, ₹100.00 plus 5% GST")).toBeTruthy();

    // D-16: the label never changes or strikes through the real price.
    const price = within(cards[1]).getByText("₹100.00");
    expect(StyleSheet.flatten(price.props.style).textDecorationLine).toBeUndefined();
    expect(within(cards[1]).queryByText(/₹/, HIDDEN)).toBe(price);
  });

  it("keeps the last words of the spoken label as the discount label after a stock note", async () => {
    world.home = {
      banners: [],
      product_of_the_day: null,
      featured: [{ ...product(1, { stock_status: "out_of_stock" }), discount_label: "10% OFF" }],
      categories: [],
    };
    await renderWithApp(<HomeScreen />);
    expect(await screen.findByLabelText("Product 1, ₹100.00 plus 5% GST, out of stock, 10% OFF")).toBeTruthy();
  });

  it("falls back to the Products grid of the first 8 when nothing is featured", async () => {
    world.products = { items: Array.from({ length: 9 }, (_, i) => product(i + 1)), page: 1, page_size: 8, total: 9 };
    await renderWithApp(<HomeScreen />);
    expect(await screen.findByText("Products")).toBeTruthy();
    expect(screen.queryByText("Featured products")).toBeNull();
    expect(screen.getAllByTestId("product-card")).toHaveLength(8);
    expect(screen.getByText("See all products")).toBeTruthy();
  });

  it("keeps See all products under the featured grid", async () => {
    world.home = { banners: [], product_of_the_day: null, featured: [product(1)], categories: [] };
    await renderWithApp(<HomeScreen />);
    await fireEvent.press(await screen.findByText("See all products"));
    expect(mockRouter.push).toHaveBeenLastCalledWith({ pathname: "/products", params: { title: "All products" } });
  });
});

describe("Home loading, refresh and error (A6)", () => {
  it("adds one 144-high banner skeleton block on the first load", async () => {
    world.homeHeld = true; // /home never answers
    await renderWithApp(<HomeScreen />);
    const block = screen.getByTestId("skeleton-banner");
    expect(StyleSheet.flatten(block.props.style).height).toBe(144);
    expect(screen.getAllByTestId("skeleton-banner")).toHaveLength(1);
  });

  it("refetches /home on pull to refresh", async () => {
    await renderWithApp(<HomeScreen />);
    await screen.findByText("Products");
    const before = world.homeCalls;
    await act(async () => {
      // The Jest mock of RefreshControl renders no props, so the pull-to-refresh handler is read from the
      // refreshControl element that the scroll view receives.
      await screen.getByTestId("home-refresh").props.refreshControl.props.onRefresh();
    });
    expect(world.homeCalls).toBe(before + 1);
  });

  it("keeps the shop error copy when /home answers 500", async () => {
    world.homeError = new ApiError(500, "internal_error", "boom");
    await renderWithApp(<HomeScreen />);
    expect(await screen.findByText("We could not load the shop")).toBeTruthy();
    expect(screen.queryByTestId("banner-slot")).toBeNull();
  });
});

// ---- Task 2: Browse, Category and Products -------------------------------------------------------

const CATEGORIES = [
  {
    id: "beverages",
    name: "Beverages",
    slug: "beverages",
    icon: "🥤",
    sort_order: 1,
    children: [
      { id: "tea", name: "Tea", slug: "tea", icon: "🍵", sort_order: 1 },
      { id: "coffee", name: "Coffee", slug: "coffee", icon: "☕", sort_order: 2 },
      { id: "juices", name: "Juices", slug: "juices", icon: "🧃", sort_order: 3 },
    ],
  },
  {
    id: "snacks",
    name: "Snacks",
    slug: "snacks",
    icon: "🍪",
    sort_order: 2,
    children: [{ id: "namkeen", name: "Namkeen", slug: "namkeen", icon: null, sort_order: 1 }],
  },
  { id: "flour", name: "Flour", slug: "flour", icon: "🍞", sort_order: 3, children: [] },
];

function product(n: number, extra: Record<string, unknown> = {}) {
  return { ...TEA, id: `p${n}`, sku: `SKU-${n}`, name: `Product ${n}`, unit: null, ...extra };
}

function pageOf(items: unknown[], page: number, total: number, size = 20) {
  return { items, page, page_size: size, total };
}

describe("Browse (A6)", () => {
  it("lists categories with singular and plural sub-category counts, hidden at zero", async () => {
    world.categories = CATEGORIES;
    await renderWithApp(<BrowseScreen />);
    expect(await screen.findByText("Beverages")).toBeTruthy();
    expect(screen.getByText("3 sub-categories")).toBeTruthy();
    expect(screen.getByText("1 sub-category")).toBeTruthy();
    expect(screen.getByLabelText("Flour")).toBeTruthy(); // no count in its label
    expect(screen.queryByText("0 sub-categories")).toBeNull();
    // The Phase 3 category API sends no product_count, so no product count is drawn.
    expect(screen.queryByText(/products/)).toBeNull();
  });

  it("opens Category for a parent with children and Products for one without", async () => {
    world.categories = CATEGORIES;
    await renderWithApp(<BrowseScreen />);
    await fireEvent.press(await screen.findByLabelText("Beverages, 3 sub-categories"));
    expect(mockRouter.push).toHaveBeenLastCalledWith("/category/beverages");
    await fireEvent.press(screen.getByLabelText("Flour"));
    expect(mockRouter.push).toHaveBeenLastCalledWith({ pathname: "/products", params: { categoryId: "flour", title: "Flour" } });
  });

  it("opens the search with the keyboard from the header icon", async () => {
    world.categories = CATEGORIES;
    await renderWithApp(<BrowseScreen />);
    await fireEvent.press(await screen.findByRole("button", { name: "Search products" }));
    expect(mockRouter.push).toHaveBeenLastCalledWith({ pathname: "/products", params: { autofocus: "1" } });
  });

  it("shows the empty and error copy", async () => {
    world.categories = [];
    const first = await renderWithApp(<BrowseScreen />);
    expect(await screen.findByText("No categories yet")).toBeTruthy();
    expect(screen.getByText("The shop has not added categories yet. Please check again soon.")).toBeTruthy();
    await first.unmount();

    world.failing.add("/categories");
    await renderWithApp(<BrowseScreen />);
    expect(await screen.findByText("We could not load categories")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try loading again" })).toBeTruthy();
  });
});

describe("Category (A6)", () => {
  it("shows All in {category} first, then each sub-category, and opens Products filtered", async () => {
    world.categories = CATEGORIES;
    mockParams = { id: "beverages" };
    await renderWithApp(<CategoryScreen />);
    expect(await screen.findByText("All in Beverages")).toBeTruthy();
    const labels = screen.getAllByRole("button").map((b) => b.props.accessibilityLabel).filter(Boolean);
    expect(labels.slice(0, 5)).toEqual(["Back to Categories", "All in Beverages", "Tea", "Coffee", "Juices"]);
    await fireEvent.press(screen.getByLabelText("Coffee"));
    expect(mockRouter.push).toHaveBeenLastCalledWith({ pathname: "/products", params: { categoryId: "coffee", title: "Coffee" } });
    await fireEvent.press(screen.getByLabelText("All in Beverages"));
    expect(mockRouter.push).toHaveBeenLastCalledWith({ pathname: "/products", params: { categoryId: "beverages", title: "Beverages" } });
    await fireEvent.press(screen.getByLabelText("Back to Categories"));
    expect(mockRouter.back).toHaveBeenCalled();
  });
});

describe("Products list and search (A7)", () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it("shows 5 skeleton rows on first load", async () => {
    world.list = () => new Promise(() => undefined); // the list request never answers
    await renderWithApp(<ProductsScreen />);
    expect(screen.getAllByTestId("skeleton-row")).toHaveLength(5);
  });

  it("shows the count line as 1 product and as many products", async () => {
    world.list = () => pageOf([product(1)], 1, 1);
    const first = await renderWithApp(<ProductsScreen />);
    expect(await screen.findByText("1 product")).toBeTruthy();
    await first.unmount();
    world.list = () => pageOf([product(1), product(2)], 1, 134);
    await renderWithApp(<ProductsScreen />);
    expect(await screen.findByText("134 products")).toBeTruthy();
  });

  it("waits 300 ms after typing, keeps old rows at 60% opacity while loading, and Clear search resets", async () => {
    world.list = (params) =>
      params.get("q") === "basmti" ? pageOf([product(9, { name: "Basmati Rice" })], 1, 1) : pageOf([product(1)], 1, 1);
    await renderWithApp(<ProductsScreen />);
    await screen.findByText("Product 1");
    expect(screen.getByTestId("product-list").props.style.opacity).toBe(1);

    jest.useFakeTimers();
    await fireEvent.changeText(screen.getByLabelText("Search by name or code"), "basmti");
    await act(async () => {
      jest.advanceTimersByTime(299);
    });
    expect(world.listCalls.some((path) => path.includes("q=basmti"))).toBe(false);

    // The server answers slowly so the placeholder state can be seen.
    let release: (value: unknown) => void = () => undefined;
    world.list = () => new Promise((resolve) => (release = resolve));
    await act(async () => {
      jest.advanceTimersByTime(2);
    });
    expect(world.listCalls.some((path) => path.includes("q=basmti"))).toBe(true);
    expect(screen.getByText("Product 1")).toBeTruthy();
    expect(screen.getByTestId("product-list").props.style.opacity).toBe(0.6);

    await act(async () => {
      release(pageOf([product(9, { name: "Basmati Rice" })], 1, 1));
    });
    expect(await screen.findByText("Basmati Rice")).toBeTruthy();
    expect(screen.getByText("1 product")).toBeTruthy();
    expect(screen.getByText("Search results")).toBeTruthy();

    jest.useRealTimers();
    world.list = () => pageOf([product(1)], 1, 1);
    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: "Clear search" }));
    });
    expect(await screen.findByText("Product 1")).toBeTruthy();
    expect(screen.getByLabelText("Search by name or code").props.value).toBe("");
  });

  it("filters by category chips and sends category_id", async () => {
    world.categories = CATEGORIES;
    mockParams = { categoryId: "beverages", title: "Beverages" };
    world.list = (params) =>
      pageOf([product(params.get("category_id") === "tea" ? 7 : 1)], 1, 1);
    await renderWithApp(<ProductsScreen />);
    expect(await screen.findByText("Product 1")).toBeTruthy();
    expect(world.listCalls[0]).toContain("category_id=beverages");
    await fireEvent.press(await screen.findByRole("button", { name: "Tea" }));
    expect(await screen.findByText("Product 7")).toBeTruthy();
    expect(world.listCalls[world.listCalls.length - 1]).toContain("category_id=tea");
    expect(screen.getByRole("button", { name: "Tea" }).props.accessibilityState.selected).toBe(true);
    expect(screen.getByRole("button", { name: "All" })).toBeTruthy();
  });

  it("loads the next page near the end, shows a failure row with a retry, and ends with That is everything.", async () => {
    let failPage2 = true;
    world.list = (params) => {
      const page = Number(params.get("page"));
      if (page === 1) return pageOf(Array.from({ length: 20 }, (_, i) => product(i + 1)), 1, 22);
      if (failPage2) throw new ApiError(0, "network_error", "Cannot reach the server.");
      return pageOf([product(21), product(22)], 2, 22);
    };
    await renderWithApp(<ProductsScreen />);
    await screen.findByText("Product 1");
    expect(screen.getByText("22 products")).toBeTruthy();
    expect(screen.queryByText("That is everything.")).toBeNull();

    await act(async () => {
      await fireEvent(screen.getByTestId("product-list-items"), "endReached");
    });
    expect(await screen.findByText("We could not load more products.")).toBeTruthy();

    failPage2 = false;
    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: "Load more products" }));
    });
    expect(await screen.findByText("That is everything.")).toBeTruthy();
    expect(world.listCalls.filter((path) => path.includes("page=2")).length).toBeGreaterThanOrEqual(2);
  });

  it("shows No products found with Clear search for an empty search", async () => {
    world.list = (params) => (params.get("q") ? pageOf([], 1, 0) : pageOf([product(1)], 1, 1));
    mockParams = {};
    await renderWithApp(<ProductsScreen />);
    await screen.findByText("Product 1");
    await fireEvent.changeText(screen.getByLabelText("Search by name or code"), "zzzz");
    expect(await screen.findByText("No products found")).toBeTruthy();
    expect(screen.getByText("Try a different word, or check the spelling.")).toBeTruthy();
    await act(async () => {
      await fireEvent.press(screen.getAllByRole("button", { name: "Clear search" })[0]);
    });
    expect(await screen.findByText("Product 1")).toBeTruthy();
  });

  it("shows Nothing here yet with Browse categories for an empty category", async () => {
    world.list = () => pageOf([], 1, 0);
    mockParams = { categoryId: "flour", title: "Flour" };
    await renderWithApp(<ProductsScreen />);
    expect(await screen.findByText("Nothing here yet")).toBeTruthy();
    expect(screen.getByText("There are no products in Flour right now. Try another category.")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Browse categories" }));
    expect(mockRouter.replace).toHaveBeenCalledWith("/categories");
  });

  it("shows We could not load products with Try loading again", async () => {
    world.list = () => {
      throw new ApiError(500, "internal_error", "boom");
    };
    await renderWithApp(<ProductsScreen />);
    expect(await screen.findByText("We could not load products")).toBeTruthy();
    world.list = () => pageOf([product(1)], 1, 1);
    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: "Try loading again" }));
    });
    expect(await screen.findByText("Product 1")).toBeTruthy();
  });

  it("shows the Out of stock chip and no ADD button, names wrap to 2 lines, and ADD adds the MOQ", async () => {
    world.list = () =>
      pageOf(
        [product(1, { stock_status: "out_of_stock", name: "A very long product name that keeps going on" }), product(2, { stock_status: "low_stock" })],
        1,
        2,
      );
    await renderWithApp(<ProductsScreen />);
    expect(await screen.findByText("Out of stock")).toBeTruthy();
    expect(screen.getByText("Only few left")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Add A very long/ })).toBeNull();
    expect(screen.getByText("A very long product name that keeps going on").props.numberOfLines).toBe(2);
    expect(screen.getAllByText("Carton of 12 · Min order 12").length).toBe(2);
    expect(screen.getAllByText(/\+ 5% GST/).length).toBe(2);

    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: "Add Product 2 to cart" }));
    });
    expect(world.puts[0].body).toEqual({ quantity: 12 });
  });

  it("shows the floating cart bar while the cart has lines", async () => {
    world.cart = cartWith(TEA, 12);
    world.list = () => pageOf([product(1)], 1, 1);
    await renderWithApp(<ProductsScreen />);
    expect(await screen.findByText("₹1,260.00 incl. GST")).toBeTruthy();
  });
});

// ---- Task 3: Product detail ---------------------------------------------------------------------

describe("Product detail (A8)", () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  async function renderDetail() {
    mockParams = { id: "tea-id" };
    await renderWithApp(<ProductScreen />);
    await screen.findByText("Premium Tea 250 g");
  }

  it("shows the peach screen details, the MOQ in the stepper and the live line total", async () => {
    await renderDetail();
    expect(screen.getByText("SKU TEA-250")).toBeTruthy();
    expect(screen.getByText("₹100.00")).toBeTruthy();
    expect(screen.getByText("MRP ₹125.00")).toBeTruthy();
    expect(screen.getByText("+ 5% GST")).toBeTruthy();
    expect(screen.getByText("In stock")).toBeTruthy();
    expect(screen.getByTestId("line-total")).toHaveTextContent("₹1,200.00");
    expect(screen.getByTestId("line-gst")).toHaveTextContent("+ GST ₹60.00");
    expect(screen.getByRole("button", { name: "Add to cart" })).toBeTruthy();
    expect(screen.getByText("About this product")).toBeTruthy();
    expect(screen.getByText("Carton of 12")).toBeTruthy();
    expect(screen.getAllByText("12 units")).toHaveLength(2);
    expect(screen.getByText("Fresh CTC leaf tea.")).toBeTruthy();
    expect(screen.getByText(/Prices do not include GST/)).toBeTruthy();
    // Names show in full on the detail screen.
    expect(screen.getByText("Premium Tea 250 g").props.numberOfLines).toBeUndefined();
  });

  it("moves by the step, updates the line total on every press and never goes below the minimum", async () => {
    await renderDetail();
    const plus = screen.getByRole("button", { name: "Increase quantity of Premium Tea 250 g by 12" });
    const minus = screen.getByRole("button", { name: "Decrease quantity of Premium Tea 250 g by 12" });
    await fireEvent.press(plus);
    expect(screen.getByTestId("line-total")).toHaveTextContent("₹2,400.00");
    expect(screen.getByTestId("line-gst")).toHaveTextContent("+ GST ₹120.00");
    await fireEvent.press(minus);
    expect(screen.getByTestId("line-total")).toHaveTextContent("₹1,200.00");
    await fireEvent.press(minus);
    expect(await screen.findByText("The minimum order is 12.")).toBeTruthy();
    expect(screen.getByTestId("line-total")).toHaveTextContent("₹1,200.00");
  });

  it("adds the chosen quantity, toasts, and then offers Go to cart", async () => {
    await renderDetail();
    await fireEvent.press(screen.getByRole("button", { name: "Increase quantity of Premium Tea 250 g by 12" }));
    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: "Add to cart" }));
    });
    expect(world.puts).toEqual([{ path: "/cart/items/tea-id", body: { quantity: 24 } }]);
    expect(await screen.findByText("Added 24 × Premium Tea 250 g to your cart.")).toBeTruthy();
    const goToCart = await screen.findByRole("button", { name: "Go to cart" });
    // The line total now comes from the server's cart line.
    expect(screen.getByTestId("line-total")).toHaveTextContent("₹2,400.00");
    await fireEvent.press(goToCart);
    expect(mockRouter.push).toHaveBeenCalledWith("/cart");
  });

  it("starts at the cart quantity, offers Update cart when it differs, and says Cart updated.", async () => {
    world.cart = cartWith(TEA, 24);
    await renderDetail();
    expect(await screen.findByRole("button", { name: "Go to cart" })).toBeTruthy();
    expect(screen.getByTestId("line-total")).toHaveTextContent("₹2,400.00");
    await fireEvent.press(screen.getByRole("button", { name: "Increase quantity of Premium Tea 250 g by 12" }));
    expect(screen.getByRole("button", { name: "Update cart" })).toBeTruthy();
    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: "Update cart" }));
    });
    expect(world.puts[0].body).toEqual({ quantity: 36 });
    expect(await screen.findByText("Cart updated.")).toBeTruthy();
    expect(await screen.findByRole("button", { name: "Go to cart" })).toBeTruthy();
  });

  it("restores the last good quantity when the server says there is not enough stock", async () => {
    world.cart = cartWith(TEA, 24);
    await renderDetail();
    await screen.findByRole("button", { name: "Go to cart" });
    await fireEvent.press(screen.getByRole("button", { name: "Increase quantity of Premium Tea 250 g by 12" }));
    expect(screen.getByTestId("line-total")).toHaveTextContent("₹3,600.00");
    world.putError = new ApiError(409, "insufficient_stock", "Not enough stock");
    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: "Update cart" }));
    });
    expect(await screen.findByText("We do not have that much in stock. Try a smaller quantity.")).toBeTruthy();
    expect(screen.getByTestId("line-total")).toHaveTextContent("₹2,400.00");
    expect(screen.getByRole("button", { name: "Go to cart" })).toBeTruthy();
    // The app never shows a stock number.
    expect(screen.queryByText(/in stock:|available/i)).toBeNull();
  });

  it("replaces the stepper and button with the out-of-stock Callout when the server says out_of_stock", async () => {
    await renderDetail();
    world.putError = new ApiError(409, "out_of_stock", "Out of stock");
    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: "Add to cart" }));
    });
    expect(await screen.findAllByText("This item is out of stock right now. Please check again later.")).not.toHaveLength(0);
    expect(screen.queryByRole("button", { name: "Add to cart" })).toBeNull();
    expect(screen.queryByLabelText("Quantity of Premium Tea 250 g")).toBeNull();
  });

  it("shows the Callout instead of the stepper for a product that is out of stock", async () => {
    world.detail = { ...DETAIL, stock_status: "out_of_stock" };
    await renderDetail();
    expect(screen.getByText("This item is out of stock right now. Please check again later.")).toBeTruthy();
    expect(screen.getByText("Out of stock")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add to cart" })).toBeNull();
    expect(screen.queryByLabelText("Quantity of Premium Tea 250 g")).toBeNull();
  });

  it("is adjustable for TalkBack with increment and decrement actions and the value in units", async () => {
    await renderDetail();
    const quantity = screen.getByLabelText("Quantity of Premium Tea 250 g");
    expect(quantity.props.accessibilityRole).toBe("adjustable");
    expect(quantity.props.accessibilityValue).toEqual({ text: "12 units" });
    expect(quantity.props.accessibilityActions.map((a: { name: string }) => a.name)).toEqual(["increment", "decrement"]);
    await act(async () => {
      quantity.props.onAccessibilityAction({ nativeEvent: { actionName: "increment" } });
    });
    expect(screen.getByLabelText("Quantity of Premium Tea 250 g").props.accessibilityValue).toEqual({ text: "24 units" });
  });

  it("repeats about 6 times a second after holding for 400 ms, and stops on release", async () => {
    await renderDetail();
    jest.useFakeTimers();
    const plus = screen.getByRole("button", { name: "Increase quantity of Premium Tea 250 g by 12" });
    await act(async () => {
      await fireEvent(plus, "longPress");
    });
    for (let i = 0; i < 3; i++) {
      await act(async () => {
        jest.advanceTimersByTime(167);
      });
    }
    expect(screen.getByLabelText("Quantity of Premium Tea 250 g").props.accessibilityValue).toEqual({ text: "60 units" });
    await act(async () => {
      await fireEvent(screen.getByRole("button", { name: "Increase quantity of Premium Tea 250 g by 12" }), "pressOut");
    });
    await act(async () => {
      jest.advanceTimersByTime(1000);
    });
    expect(screen.getByLabelText("Quantity of Premium Tea 250 g").props.accessibilityValue).toEqual({ text: "60 units" });
  });

  it("shows the emoji on the peach tile when there is no photo", async () => {
    await renderDetail();
    // The emoji is decorative: hidden from TalkBack, so it is found only with hidden elements included.
    expect(screen.getByText("🍵", HIDDEN)).toBeTruthy();
    expect(screen.queryByTestId("product-photo")).toBeNull();
  });

  it("shows a neutral image icon when there is neither photo nor emoji", async () => {
    world.detail = { ...DETAIL, icon: null };
    await renderDetail();
    expect(screen.getByText("image-outline", HIDDEN)).toBeTruthy();
  });

  it("sends the token as a header only, never in the URL, with a token-free disk cache key", async () => {
    world.detail = { ...DETAIL, images: [{ thumb_url: "/media/m1/thumb", full_url: "/media/m1/full" }] };
    await renderDetail();
    const photo = await screen.findByTestId("product-photo");
    expect(photo.props.source.uri).toBe("http://api.test/media/m1/full");
    expect(photo.props.source.headers).toEqual({ Authorization: "Bearer test-token" });
    expect(photo.props.source.cacheKey).toBe("/media/m1/full");
    expect(photo.props.cachePolicy).toBe("disk");
    expect(photo.props.accessibilityLabel).toBe("Premium Tea 250 g");
    expect(screen.queryAllByTestId("photo-dot")).toHaveLength(0);
    // A failed photo falls back to the emoji tile.
    await fireEvent(photo, "error");
    expect(await screen.findByText("🍵", HIDDEN)).toBeTruthy();
    expect(screen.queryByTestId("product-photo")).toBeNull();
  });

  it("shows a pager with dots and Photo 2 of 3 when there are several photos", async () => {
    world.detail = {
      ...DETAIL,
      images: [1, 2, 3].map((n) => ({ thumb_url: `/media/m${n}/thumb`, full_url: `/media/m${n}/full` })),
    };
    await renderDetail();
    expect(await screen.findAllByTestId("photo-dot")).toHaveLength(3);
    expect(screen.getByLabelText("Photo 1 of 3")).toBeTruthy();
    await act(async () => {
      await fireEvent(screen.getByTestId("photo-list"), "momentumScrollEnd", { nativeEvent: { contentOffset: { x: 750 } } });
    });
    expect(screen.getByLabelText("Photo 2 of 3")).toBeTruthy();
  });

  it("goes back with the Back to products button", async () => {
    await renderDetail();
    await fireEvent.press(screen.getByRole("button", { name: "Back to products" }));
    expect(mockRouter.back).toHaveBeenCalled();
  });

  it("shows the not-found and error states", async () => {
    mockParams = { id: "gone" };
    world.detail = new ApiError(404, "not_found", "Not found");
    const first = await renderWithApp(<ProductScreen />);
    expect(await screen.findByText("We could not find that product")).toBeTruthy();
    await first.unmount();
    world.detail = new ApiError(0, "network_error", "Cannot reach the server.");
    await renderWithApp(<ProductScreen />);
    expect(await screen.findByText("We could not load this product")).toBeTruthy();
  });
});
