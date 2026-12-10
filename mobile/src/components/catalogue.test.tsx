import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import type { ReactNode } from "react";

import HomeScreen from "../../app/(app)/(tabs)/index";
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
  products: unknown;
  cart: unknown;
  puts: { path: string; body: unknown }[];
  putError: unknown;
  /** Paths that answer with a network error until cleared. */
  failing: Set<string>;
}

let world: World;

function resetWorld() {
  world = {
    home: { banners: [], product_of_the_day: null, featured: [], categories: [] },
    products: { items: [TEA], page: 1, page_size: 8, total: 1 },
    cart: EMPTY_CART,
    puts: [],
    putError: null,
    failing: new Set(),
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
  if (path === "/home") return world.home;
  if (path.startsWith("/products?page_size=8")) return world.products;
  if (path === "/cart") return world.cart;
  throw new Error(`unexpected request ${path}`);
});

function renderWithApp(node: ReactNode) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } } });
  return render(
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
    renderWithApp(<HomeScreen />);

    const add = await screen.findByRole("button", { name: "Add Premium Tea 250 g to cart" });
    expect(screen.queryByText("In cart 12")).toBeNull();
    expect(screen.queryByText("View cart")).toBeNull();

    await act(async () => {
      fireEvent.press(add);
    });

    expect(world.puts).toEqual([{ path: "/cart/items/tea-id", body: { quantity: 12 } }]);
    expect(await screen.findByText("Added 12 × Premium Tea 250 g to your cart.")).toBeTruthy();
    expect(await screen.findByText("In cart 12")).toBeTruthy();
    expect(screen.getByText("1 item")).toBeTruthy();
    expect(screen.getByText("₹1,260.00 incl. GST")).toBeTruthy();
    expect(screen.getByLabelText("View cart, 1 item, total ₹1,260.00 including GST")).toBeTruthy();

    fireEvent.press(screen.getByText("View cart"));
    expect(mockRouter.push).toHaveBeenCalledWith("/cart");
  });

  it("never sends a price or total, only the quantity", async () => {
    renderWithApp(<HomeScreen />);
    await act(async () => {
      fireEvent.press(await screen.findByRole("button", { name: "Add Premium Tea 250 g to cart" }));
    });
    expect(Object.keys(world.puts[0].body as object)).toEqual(["quantity"]);
  });

  it("answers a refused add with the shop's words and leaves ADD in place", async () => {
    world.putError = new ApiError(409, "insufficient_stock", "Not enough stock");
    renderWithApp(<HomeScreen />);
    await act(async () => {
      fireEvent.press(await screen.findByRole("button", { name: "Add Premium Tea 250 g to cart" }));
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
    mockApiJson.mockImplementationOnce(() => new Promise(() => undefined)); // /home never answers
    renderWithApp(<HomeScreen />);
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
    renderWithApp(<HomeScreen />);
    expect(await screen.findByText("Shop by category")).toBeTruthy();
    expect(screen.getByText("See all categories")).toBeTruthy();
    expect(screen.getByText("Products")).toBeTruthy();
    expect(screen.getByText("See all products")).toBeTruthy();

    fireEvent.press(screen.getByLabelText("Tea"));
    expect(mockRouter.push).toHaveBeenLastCalledWith({ pathname: "/products", params: { categoryId: "c1", title: "Tea" } });
    fireEvent.press(screen.getByLabelText("Rice"));
    expect(mockRouter.push).toHaveBeenLastCalledWith("/category/c2");
    fireEvent.press(screen.getByText("See all categories"));
    expect(mockRouter.push).toHaveBeenLastCalledWith("/categories");
  });

  it("uses the Featured products title when the server sends featured products", async () => {
    world.home = { banners: [], product_of_the_day: null, featured: [TEA], categories: [] };
    renderWithApp(<HomeScreen />);
    expect(await screen.findByText("Featured products")).toBeTruthy();
  });

  it("renders no banner and no product-of-the-day gap while both are empty", async () => {
    renderWithApp(<HomeScreen />);
    await screen.findByText("Products");
    expect(screen.queryByText("Product of the day")).toBeNull();
    expect(screen.queryByTestId("banner-slot")).toBeNull();
  });

  it("shows ErrorState below the header when the shop cannot be loaded, and retries", async () => {
    world.failing.add("/home");
    renderWithApp(<HomeScreen />);
    expect(await screen.findByText("We could not load the shop")).toBeTruthy();
    expect(screen.getByLabelText("Delivering to Ramesh Traders")).toBeTruthy();
    world.failing.clear();
    await act(async () => {
      fireEvent.press(screen.getByRole("button", { name: "Try loading again" }));
    });
    expect(await screen.findByText("Products")).toBeTruthy();
  });

  it("shows the empty catalogue copy", async () => {
    world.products = { items: [], page: 1, page_size: 8, total: 0 };
    renderWithApp(<HomeScreen />);
    expect(await screen.findByText("No products yet")).toBeTruthy();
    expect(screen.getByText("The shop has not added products yet. Please check again soon.")).toBeTruthy();
  });

  it("keeps the business name on one line and speaks it in full", async () => {
    renderWithApp(<HomeScreen />);
    const name = await screen.findByText("Ramesh Traders");
    expect(name.props.numberOfLines).toBe(1);
    expect(screen.getByLabelText("Delivering to Ramesh Traders")).toBeTruthy();
  });

  it("opens Products with the keyboard from the search bar", async () => {
    renderWithApp(<HomeScreen />);
    fireEvent.press(await screen.findByLabelText("Search products"));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: "/products", params: { autofocus: "1" } });
  });

  it("has no ADD button for an out-of-stock product and shows its chip", async () => {
    world.products = { items: [{ ...TEA, stock_status: "out_of_stock" }], page: 1, page_size: 8, total: 1 };
    renderWithApp(<HomeScreen />);
    expect(await screen.findByText("Out of stock")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add Premium Tea 250 g to cart" })).toBeNull();
  });
});

