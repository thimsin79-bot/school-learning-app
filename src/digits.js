// Khmer digits to Latin ones: "១៥/០៣" is "15/03". For the pages and the API.
export const latinDigits = (text) => text.replace(/[០-៩]/g, (d) => '០១២៣៤៥៦៧៨៩'.indexOf(d));
