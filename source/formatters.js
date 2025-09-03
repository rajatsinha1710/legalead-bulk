import UserAgent from "user-agents";

export const formatDate = (date, days) => {
  // Create a new date object to avoid mutating the original
  const newDate = new Date(date);
  
  if (days) {
    newDate.setDate(newDate.getDate() - days);
  }

  // Format as DD/MM/YYYY (Israeli format)
  const day = String(newDate.getDate()).padStart(2, '0');
  const month = String(newDate.getMonth() + 1).padStart(2, '0');
  const year = newDate.getFullYear();
  
  return `${day}/${month}/${year}`;
};

export const formattedUserAgent = (deviceCategory = "desktop", platform = "MacIntel") => {
  return new UserAgent({ deviceCategory, platform }).toString();
};
