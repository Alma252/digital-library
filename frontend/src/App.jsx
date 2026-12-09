import { Navigate, Route, Routes } from "react-router-dom";
import Layout from "./components/Layout";
import ProtectedRoute from "./components/ProtectedRoute.jsx";
import AdminResourceList from "./pages/AdminResourceList.jsx";
import Login from "./pages/Login";
import Register from "./pages/Register";
import ResourceDetail from "./pages/ResourceDetail";
import ResourceList from "./pages/ResourceList";
import ResourceForm from "./pages/ResourceForm";
import ChangePassword from "./pages/ChangePassword.jsx";

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<ResourceList />} />
        <Route path="resources/new" element={<ResourceForm />} />
        <Route path="resources/:id/edit" element={<ResourceForm />} />
        <Route path="resources/:id" element={<ResourceDetail />} />
        <Route path="login" element={<Login />} />
        <Route path="register" element={<Register />} />

        <Route element={<ProtectedRoute />}>
          <Route path="change-password" element={<ChangePassword />} />
        </Route>

        <Route element={<ProtectedRoute roles={['librarian', 'admin']} />}>
          <Route path="panel" element={<Navigate to="/panel/resources" replace />} />
          <Route path="panel/resources" element={<AdminResourceList />} />
        </Route>
      </Route>
    </Routes>
  );
}
