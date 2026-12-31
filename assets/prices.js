/* Baseera: the one switch for every subscription price on the site.
   null means «حسب الطلب» everywhere: the packages page, the savings calculator on the home page, the assistant's
   savings answer, the demo platform's billing screen (which then shows example amounts marked «مثال») and the
   default plans of the billing screen.
   To publish prices once they are approved, set the price per device per month before VAT, in SAR, for example:
   window.BASEERA_PRICES={basic:0,pro:0,heavy:0};
   While this is null no price figure is in the pages' source. */
window.BASEERA_PRICES=null;
