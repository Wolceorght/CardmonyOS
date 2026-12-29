import { createApp } from 'vue'
import App from './App.vue'
import FooterInformation from './FooterInformation.vue'
import CustomResource from './CustomResource.vue'
import CardHistory from './CardHistory.vue'

createApp(App).mount('#app')
createApp(CustomResource).mount('#customResource')
createApp(CardHistory).mount('#cardHistory')
createApp(FooterInformation).mount('#footerInformation')