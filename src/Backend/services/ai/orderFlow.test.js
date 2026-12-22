import assert from "node:assert/strict";
import test, { after, before, beforeEach } from "node:test";

import { formatCountryMoney } from "../../../data/globalCountryProfiles.js";
import { enterKaiFlow, registerKaiFlow } from "./kaiFlowSwitch.js";
import {
  cancelOrderFlow,
  cancelOrderPicker,
  chooseOrderOption,
  editOrderAnswer,
  getOrderFlow,
  onOrderHandOff,
  orderFlowWantsText,
  parseQuantity,
  setOrderFlowServices,
  startProductOrder,
  submitOrderPickedLocation,
  submitOrderText,
  understandOrderRequest,
} from "./orderFlow.js";

// KunThai is used in many countries, and the phone check and the way a
// number is shown follow the buyer's own country (the one saved for their
// account). Each test sets that country itself, so nothing here depends on
// the time zone of the machine running the tests: GitHub's servers run on
// UTC, which the app would otherwise read as the United States.
const storedCountry = new Map();
const inCountry = (iso2) => storedCountry.set("kunthai.activeCountryIso", iso2);
const hadWindow = "window" in globalThis;
const previousWindow = globalThis.window;
before(() => {
  globalThis.window = {
    ...(previousWindow || {}),
    localStorage: {
      getItem: (key) => (storedCountry.has(key) ? storedCountry.get(key) : null),
      setItem: (key, value) => storedCountry.set(key, String(value)),
      removeItem: (key) => storedCountry.delete(key),
    },
  };
});
beforeEach(() => storedCountry.clear());
after(() => {
  if (hadWindow) globalThis.window = previousWindow;
  else delete globalThis.window;
});

const money = (amount) => formatCountryMoney(amount, "");

const RICE = {
  id: "rice-25",
  name: "Rice 25kg",
  price: 500,
  discountPrice: 0,
  stock: 12,
  details: { minimumOrderQuantity: 2 },
  tierPricing: [{ minQty: 5, price: 450 }],
  deliveryAvailable: true,
  pickupAvailable: true,
  businessId: "kamara-wholesale",
  seller: { name: "Kamara Wholesale" },
};

const HOME = {
  label: "Home",
  text: "12 Wilkinson Road",
  fill: {
    address: "12 Wilkinson Road",
    detectedAddress: "Wilkinson Road, Freetown",
    coordinates: { latitude: 8.48, longitude: -13.23 },
    addressType: "Home",
    customCategory: "",
    buyerName: "Ibrahim Kamara",
    phone: "076 123 456",
    note: "Blue gate",
  },
};

let opened = [];
// The fixtures above are a Freetown seller and buyer, so the country is Sierra
// Leone unless a test picks another.
function setUpServices({ product = RICE, addresses = [HOME], profile = { displayName: "Ibrahim K", phone: "077 000 000" }, country = "SL" } = {}) {
  inCountry(country);
  opened = [];
  setOrderFlowServices({
    loadProduct: async () => (product instanceof Error ? Promise.reject(product) : product),
    loadAddresses: async () => addresses,
    loadProfile: async () => profile,
    openOrder: (request) => opened.push(request),
  });
}

const settle = async () => {
  for (let tries = 0; tries < 100; tries += 1) {
    await new Promise((resolve) => setTimeout(resolve, 2));
    if (!getOrderFlow().busy) return;
  }
};
const kai = () => getOrderFlow().transcript.filter((entry) => entry.from === "kai").map((entry) => entry.text);
const lastKai = () => kai().slice(-1)[0];
const question = () => getOrderFlow().question;
const summaryRows = () => [...getOrderFlow().transcript].reverse().find((entry) => entry.card?.type === "summary")?.card.rows || [];
const row = (label) => summaryRows().find(([name]) => name === label)?.[1];

async function answer(text) {
  submitOrderText(text);
  await settle();
}

test("quantities are read the way people write them", () => {
  assert.equal(parseQuantity("6"), 6);
  assert.equal(parseQuantity("I want 6 bags please"), 6);
  assert.equal(parseQuantity("two"), 2);
  assert.equal(parseQuantity("a dozen"), 12);
  assert.equal(parseQuantity("2 dozen"), 24);
  assert.equal(parseQuantity("half a dozen"), 6);
  assert.equal(parseQuantity("some"), null);
});

test("one sentence: quantity, delivery and a saved address are read from the order message", () => {
  const rice = { name: "Rice 25kg" };
  assert.deepEqual(understandOrderRequest("I want 6 bags of rice delivered to my home", rice), { quantity: 6, fulfillment: "delivery", addressWord: "home" });
  assert.deepEqual(understandOrderRequest("rice 25kg, 3 please, I'll pick it up", rice), { quantity: 3, fulfillment: "pickup", addressWord: "" });
  assert.equal(understandOrderRequest("buy a dozen eggs", { name: "Eggs" }).quantity, 12);
  assert.equal(understandOrderRequest("pickled fish x4", { name: "Fish" }).quantity, 4);
  assert.equal(understandOrderRequest("pickled fish x4", { name: "Fish" }).fulfillment, "", "pickled is not a pickup");
  // A size, a price or a number in the product's name is not a quantity.
  assert.equal(understandOrderRequest("the 25kg rice", rice).quantity, null);
  assert.equal(understandOrderRequest("iphone 15 for 5000", { name: "iPhone 15 Pro" }).quantity, null);
  assert.equal(understandOrderRequest("I want 2 iPhone 15", { name: "Phone" }).quantity, null, "two plain numbers: ask");
  assert.deepEqual(understandOrderRequest("", rice), { quantity: null, fulfillment: "", addressWord: "" });
});

test("one sentence: an order message skips the questions it already answers", async () => {
  setUpServices();
  try {
    startProductOrder({ id: "rice-25" }, { request: "I want 6 bags of rice, deliver to my home" });
    await settle();
    assert.ok(kai().includes("From your message: Quantity: 6 · Delivery."), kai().join(" | "));
    assert.ok(kai().includes("Delivery to: 12 Wilkinson Road"));
    assert.equal(question().step, "contact", "quantity, delivery and address are not asked");
    assert.equal(getOrderFlow().data.quantity, 6);

    // A quantity below the minimum is asked again, not used.
    startProductOrder({ id: "rice-25" }, { request: "just 1 bag please" });
    await settle();
    assert.equal(question().step, "quantity");
    assert.ok(!kai().some((line) => line.startsWith("From your message")));
  } finally {
    cancelOrderFlow({ silent: true });
  }
});

test("KAI takes a delivery order question by question and opens the filled order form", async () => {
  setUpServices();
  let handedOff = 0;
  const stopListening = onOrderHandOff(() => {
    handedOff += 1;
  });
  try {
    startProductOrder({ id: "rice-25", name: "Rice" });
    await settle();
    assert.match(kai()[0], /^Let's order Rice 25kg from Kamara Wholesale\./);
    assert.equal(getOrderFlow().transcript[0].card.type, "product");
    assert.equal(getOrderFlow().transcript[0].card.price, money(500));

    // How many: minimum 2, 12 in stock, bulk price from 5.
    assert.equal(question().step, "quantity");
    assert.match(lastKai(), /12 in stock/);
    assert.match(lastKai(), /minimum order 2/);
    assert.ok(lastKai().includes(`${money(450)} each from 5`), lastKai());
    assert.deepEqual(question().options.map((option) => option.value), ["2", "3", "4", "5"]);
    await answer("1");
    assert.match(lastKai(), /^The minimum order is 2\./);
    await answer("20");
    assert.match(lastKai(), /^Only 12 are in stock\./);
    await answer("I want 6 bags");

    assert.equal(question().step, "fulfillment");
    await answer("please deliver it");

    // A saved address, picked by its name, brings its contact with it.
    assert.equal(question().step, "address");
    assert.deepEqual(question().options.map((option) => option.value), ["saved:0", "here", "pin"]);
    assert.equal(question().options[0].label, "Home: 12 Wilkinson Road");
    await answer("home");
    assert.ok(kai().includes("Delivery to: 12 Wilkinson Road"));

    assert.equal(question().step, "contact");
    assert.equal(lastKai(), "Use Ibrahim Kamara, +232 76 123 456 for this order?", "the saved number is shown with its country code");
    await answer("yes");

    assert.equal(question().step, "note");
    assert.deepEqual(question().options.map((option) => option.label), ["Blue gate", "No note"]);
    chooseOrderOption("saved");
    await settle();

    // The summary uses the same prices the order form does.
    assert.equal(question().step, "summary");
    assert.match(lastKai(), /Nothing is sent until you tap Complete order there\./);
    assert.equal(row("Quantity"), `6 × ${money(450)}`);
    assert.equal(row("Total"), `${money(2700)} · bulk price`);
    assert.equal(row("Method"), "Delivery");
    assert.equal(row("Deliver to"), "12 Wilkinson Road");
    assert.equal(row("Contact"), "Ibrahim Kamara · +232 76 123 456");
    assert.equal(row("Note"), "Blue gate");
    assert.equal(opened.length, 0, "nothing opens before the buyer says so");

    chooseOrderOption("review");
    assert.equal(opened.length, 1);
    assert.equal(opened[0].product.id, "rice-25");
    assert.deepEqual(opened[0].order, {
      quantity: 6,
      fulfillment: "delivery",
      buyerName: "Ibrahim Kamara",
      phone: "+232 76 123 456",
      address: "12 Wilkinson Road",
      detectedAddress: "Wilkinson Road, Freetown",
      coordinates: { latitude: 8.48, longitude: -13.23 },
      addressType: "Home",
      customCategory: "",
      note: "Blue gate",
    });
    assert.match(lastKai(), /^I've opened the order form with your answers\. Check it, then tap Complete order/);
    assert.equal(getOrderFlow().active, false);
    assert.equal(handedOff, 1, "the chat steps out of the way");
  } finally {
    stopListening();
    cancelOrderFlow({ silent: true });
  }
});

test("a pickup-only product asks when it will be collected, and summary lines can be changed", async () => {
  setUpServices({
    product: { ...RICE, id: "palm-oil", name: "Palm oil 5L", stock: 3, details: {}, tierPricing: [], deliveryAvailable: false, pickupAvailable: true },
    profile: { displayName: "Fatmata" },
  });
  try {
    startProductOrder({ id: "palm-oil" });
    await settle();
    assert.deepEqual(question().options.map((option) => option.value), ["1", "2", "3"]);
    chooseOrderOption("2");
    await settle();
    assert.ok(kai().includes("Kamara Wholesale doesn't deliver this item, so you'll collect it from them."));
    assert.equal(question().step, "pickupNote");
    chooseOrderOption("pickupTomorrow");
    await settle();

    // No phone on the profile: KAI asks for the name and the number.
    assert.equal(question().step, "name");
    await answer("yes");
    assert.equal(question().step, "name", "a bare yes is not a name");
    await answer("my name is fatmata sesay");
    assert.equal(question().step, "phone");
    await answer("12");
    assert.equal(question().step, "phone", "a number that is too short is asked again");
    await answer("my number is 076 123 456");
    assert.equal(question().step, "note");
    await answer("no");

    assert.equal(question().step, "summary");
    assert.equal(row("Method"), "Pickup");
    assert.equal(summaryRows().find(([name]) => name === "Method")[2], "", "pickup is fixed for this seller");
    assert.equal(row("Pickup"), "Tomorrow");
    assert.equal(row("Contact"), "Fatmata Sesay · +232 76 123 456");
    assert.equal(row("Note"), undefined);

    // Tap Quantity: that question again, then straight back to the summary.
    editOrderAnswer("quantity");
    assert.equal(getOrderFlow().transcript.filter((entry) => entry.from === "user").slice(-1)[0].text, "Change: Quantity");
    assert.match(lastKai(), new RegExp(`\\nNow: 2 × ${money(500).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\.$`));
    await answer("3");
    assert.equal(question().step, "summary");
    assert.equal(row("Quantity"), `3 × ${money(500)}`);
    assert.equal(row("Total"), money(1500));

    // "change the note", typed.
    await answer("change the note");
    assert.equal(question().step, "note");
    await answer("Call me when it's packed");
    assert.equal(row("Note"), "Call me when it's packed");

    await answer("yes");
    assert.equal(opened.length, 1);
    assert.equal(opened[0].order.fulfillment, "pickup");
    assert.equal(opened[0].order.address, "Tomorrow", "the pickup note goes in the form's pickup field");
    assert.equal(opened[0].order.coordinates, null);
    assert.equal(opened[0].order.quantity, 3);
  } finally {
    cancelOrderFlow({ silent: true });
  }
});

test("a pin on the map sets the delivery address; closing the map asks again", async () => {
  setUpServices({ addresses: [] });
  try {
    startProductOrder({ id: "rice-25" });
    await settle();
    chooseOrderOption("2");
    await settle();
    chooseOrderOption("delivery");
    await settle();
    assert.deepEqual(question().options.map((option) => option.value), ["here", "pin"]);

    chooseOrderOption("pin");
    assert.deepEqual(getOrderFlow().picker, { kind: "dropoff", start: "dropPin" });
    assert.equal(orderFlowWantsText(), false, "typing waits while the map is open");
    cancelOrderPicker();
    await settle();
    assert.equal(question().step, "address");

    chooseOrderOption("here");
    assert.equal(getOrderFlow().picker.start, "current");
    submitOrderPickedLocation({ lat: 8.4876, lng: -13.2344, address: "Lumley Beach Road, Freetown" });
    await settle();
    assert.ok(kai().includes("Delivery to: Lumley Beach Road, Freetown"));
    assert.equal(question().step, "contact");
    assert.deepEqual(getOrderFlow().data.coordinates, { latitude: 8.4876, longitude: -13.2344 });
  } finally {
    cancelOrderFlow({ silent: true });
  }
});

test("a restaurant meal is ordered the same way, without a stock count", async () => {
  const listing = { type: "restaurant", item: { id: "jollof-1", name: "Jollof rice" } };
  const meal = {
    id: "jollof-1",
    name: "Jollof rice with chicken",
    price: 60,
    stock: 999,
    isVertical: true,
    verticalType: "restaurant",
    deliveryAvailable: true,
    pickupAvailable: false,
    businessId: "mama-joes",
    seller: { name: "Mama Joe's Kitchen" },
    kaiListing: listing,
  };
  setUpServices({ product: meal });
  try {
    startProductOrder(meal);
    await settle();
    assert.match(kai()[0], /^Let's order Jollof rice with chicken from Mama Joe's Kitchen\./);
    assert.equal(question().step, "quantity");
    assert.equal(lastKai(), `How many would you like?\n${money(60)} each`, "no placeholder stock count");
    assert.deepEqual(question().options.map((option) => option.value), ["1", "2", "3"]);
    await answer("two plates");

    // The restaurant only delivers: KAI says so and asks where.
    assert.ok(kai().includes("Mama Joe's Kitchen delivers this item; there's no pickup."), kai().join(" | "));
    assert.equal(question().step, "address");
    await answer("home");
    await answer("yes");
    await answer("extra pepper please");
    assert.equal(question().step, "summary");
    assert.equal(row("Total"), money(120));

    chooseOrderOption("review");
    assert.equal(opened.length, 1);
    assert.equal(opened[0].product.verticalType, "restaurant");
    assert.equal(opened[0].product.kaiListing, listing, "the meal's catalog row goes with it, so the meal can be opened");
    assert.equal(opened[0].order.quantity, 2);
    assert.equal(opened[0].order.fulfillment, "delivery");
    assert.equal(opened[0].order.note, "extra pepper please");
  } finally {
    cancelOrderFlow({ silent: true });
  }
});

// One buyer per country: the number saved on their profile, written the way
// people write it at home, and how KAI shows it back.
const BUYERS = [
  { country: "SL", phone: "076 123 456", shown: "+232 76 123 456", place: "Lumley Beach Road, Freetown" },
  { country: "US", phone: "(415) 555-0132", shown: "+1 415 555 0132", place: "Market Street, San Francisco" },
  { country: "GB", phone: "07700 900123", shown: "+44 7700 900123", place: "Oxford Street, London" },
  { country: "NG", phone: "0803 123 4567", shown: "+234 803 123 4567", place: "Allen Avenue, Lagos" },
];

async function orderToContact({ country, phone, place }) {
  setUpServices({ addresses: [], profile: { displayName: "Ama Mensah", phone }, country });
  startProductOrder({ id: "rice-25" });
  await settle();
  chooseOrderOption("2");
  await settle();
  chooseOrderOption("delivery");
  await settle();
  chooseOrderOption("here");
  submitOrderPickedLocation({ lat: 1, lng: 1, address: place });
  await settle();
}

for (const buyer of BUYERS) {
  test(`a buyer in ${buyer.country} sees their own number with their country code`, async () => {
    try {
      await orderToContact(buyer);
      assert.equal(question().step, "contact", `${buyer.phone} is a valid ${buyer.country} number`);
      assert.equal(lastKai(), `Use Ama Mensah, ${buyer.shown} for this order?`);

      // "Change": the phone box shows that country's code.
      chooseOrderOption("change");
      await settle();
      await answer("Ama Mensah");
      assert.equal(question().step, "phone");
      const dialCode = buyer.shown.split(" ")[0];
      assert.ok(question().input.placeholder.startsWith(`${dialCode} `), question().input.placeholder);

      await answer(`my number is ${buyer.phone}`);
      assert.equal(question().step, "note");
      assert.equal(getOrderFlow().data.phone, buyer.shown);
    } finally {
      cancelOrderFlow({ silent: true });
    }
  });
}

test("a number with another country's code is accepted and keeps that code", async () => {
  try {
    // A buyer in Sierra Leone whose profile has a UK number.
    await orderToContact({ country: "SL", phone: "+44 7700 900123", place: "Lumley Beach Road, Freetown" });
    assert.equal(question().step, "contact");
    assert.equal(lastKai(), "Use Ama Mensah, +44 7700 900123 for this order?");

    // Typed: a Nigerian number, in Sierra Leone.
    chooseOrderOption("change");
    await settle();
    await answer("Ama Mensah");
    await answer("+234 803 123 4567");
    assert.equal(question().step, "note");
    assert.equal(getOrderFlow().data.phone, "+234 803 123 4567");

    // A number with no code is still checked against the buyer's own country.
    setUpServices({ addresses: [], profile: { displayName: "Ama Mensah", phone: "0803 123 4567" }, country: "SL" });
    startProductOrder({ id: "rice-25" });
    await settle();
    chooseOrderOption("2");
    await settle();
    chooseOrderOption("delivery");
    await settle();
    chooseOrderOption("here");
    submitOrderPickedLocation({ lat: 1, lng: 1, address: "Lumley Beach Road, Freetown" });
    await settle();
    assert.equal(question().step, "name", "a Nigerian number without +234 is not a Sierra Leone number");
  } finally {
    cancelOrderFlow({ silent: true });
  }
});

test("out of stock, unavailable, or stopped: nothing is ordered", async () => {
  setUpServices({ product: { ...RICE, stock: 0 } });
  startProductOrder({ id: "rice-25" });
  await settle();
  assert.equal(lastKai(), "Rice 25kg is out of stock right now, so it can't be ordered.");
  assert.equal(getOrderFlow().active, false);
  assert.equal(question(), null);

  setUpServices({ product: new Error("offline") });
  startProductOrder({ id: "rice-25", name: "Rice" });
  await settle();
  assert.equal(lastKai(), "I couldn't open this product right now. Please try again in a moment.");

  setUpServices();
  startProductOrder({ id: "rice-25" });
  await settle();
  cancelOrderFlow();
  assert.equal(lastKai(), "OK, I've stopped. Nothing was ordered.");
  assert.equal(getOrderFlow().active, false);
  assert.equal(opened.length, 0);
  cancelOrderFlow({ silent: true });
});

test("only one guided KAI flow runs at a time", async () => {
  let guideCleared = 0;
  registerKaiFlow("test-guide", () => {
    guideCleared += 1;
  });
  setUpServices();
  try {
    startProductOrder({ id: "rice-25" });
    await settle();
    assert.equal(guideCleared, 1, "starting an order clears the other flows");
    assert.ok(getOrderFlow().transcript.length);

    enterKaiFlow("trip");
    assert.equal(getOrderFlow().transcript.length, 0, "a trip booking clears the order");
    assert.equal(getOrderFlow().active, false);
  } finally {
    registerKaiFlow("test-guide", () => {});
    cancelOrderFlow({ silent: true });
  }
});
