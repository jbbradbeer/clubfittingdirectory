/** Plain-English labels for the codes stored on form requests. */
export const FITTING_LABELS: Record<string, string> = {
  driver: "Driver", irons: "Irons", wedges: "Wedges",
  putter: "Putter", full_bag: "Full bag", other: "Other",
}

export const TIME_LABELS: Record<string, string> = {
  morning: "Morning", afternoon: "Afternoon", evening: "Evening", flexible: "Flexible",
}

export const OUTCOME_LABELS: Record<string, string> = {
  shop_replied: "Shop replied", connected: "Golfer connected", booked: "Booked",
  no_response: "No response", closed: "Closed",
}

export const FORM_STATUS_LABELS: Record<string, string> = {
  new: "New", contacted: "Contacted", booked: "Booked", closed: "Closed",
  held_payment: "Held (free request used)",
}
