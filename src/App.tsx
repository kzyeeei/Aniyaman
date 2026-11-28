import { BrowserRouter } from 'react-router-dom';
import SplashGate from './components/Splash';
import { AuthProvider } from './context/AuthContext';
import { AppRoutes } from './routes';

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <AppRoutes />
        <SplashGate />
      </AuthProvider>
    </BrowserRouter>
  );
}
