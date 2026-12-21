import { loginUser, registerCustomer } from '../services/auth.service.js';

export async function register(request, response) {
  const result = await registerCustomer(request.body);
  response.status(201).json(result);
}

export async function login(request, response) {
  const result = await loginUser(request.body);
  response.status(200).json(result);
}
